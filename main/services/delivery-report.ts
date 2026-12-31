import {
  dayBoundsInTimezone,
  getDatabase,
  now,
  parseDbTimestamp,
  tenantBusinessDayStartTime,
} from '../db';
import { getCurrencyMinorUnitFactor } from '../countries';
import { getTenantCurrency } from './refund';
import { tenantTimezone } from './cash-drawer-movements';
import { SETTLED_BUSINESS_DAY_SQL } from './business-day-attribution';

export type DeliveryReportMode = 'private' | 'external';
export type DeliveryReportPaymentStatus =
  | 'paid'
  | 'partial'
  | 'unpaid'
  | 'refunded'
  | 'partially_refunded';

export interface DeliveryReportOrderItem {
  id: number;
  orderNumber: string;
  billNumber: string | null;
  status: string;
  paymentStatus: DeliveryReportPaymentStatus;
  createdAt: string;
  customerName: string | null;
  customerPhone: string | null;
  courierName: string | null;
  zoneName: string | null;
  address: string | null;
  deliveryChargeCents: number;
  totalCents: number;
  paidCents: number;
  refundedCents: number;
  netCollectedCents: number;
  balanceCents: number;
}

export interface DeliveryReportCourierSummary {
  courierName: string;
  orderCount: number;
  deliveryChargeCents: number;
  totalCents: number;
  pendingCents: number;
}

export interface DeliveryReportData {
  deliveryMode: DeliveryReportMode;
  scopeType: 'business_day' | 'closure' | 'date';
  businessDate: string | null;
  businessDayNumber: number | null;
  zNumber: number | null;
  periodStart: string;
  periodEnd: string;
  printedAt: string;
  completedOnly: boolean;
  orders: DeliveryReportOrderItem[];
  byCourier: DeliveryReportCourierSummary[];
  totals: {
    orderCount: number;
    completedCount: number;
    deliveryChargeCents: number;
    orderTotalCents: number;
    collectedCents: number;
    refundedCents: number;
    netCollectedCents: number;
    pendingCents: number;
  };
}

export interface DeliveryReportScopeInput {
  deliveryMode: DeliveryReportMode;
  businessDayId?: number;
  closureId?: number;
  date?: string;
  completedOnly?: boolean;
}

export class DeliveryReportError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'DeliveryReportError';
    this.statusCode = statusCode;
  }
}

function addOneSecondSqlTimestamp(ts: string): string {
  const ms = parseDbTimestamp(ts).getTime();
  if (!Number.isFinite(ms)) return ts;
  return new Date(ms + 1000).toISOString().replace('T', ' ').replace(/\..*$/, '');
}

type RawDeliveryReportRow = {
  id: number;
  order_number: string;
  status: string;
  created_at: string;
  delivery_customer_name: string | null;
  delivery_customer_phone: string | null;
  delivery_courier_name: string | null;
  delivery_zone_name: string | null;
  delivery_address: string | null;
  delivery_charge: number;
  total: number;
  linked_customer_name: string | null;
  linked_customer_phone: string | null;
  bill_count: number;
  first_bill_number: string | null;
  paid_bills: number;
  refunded_bills: number;
  partially_refunded_bills: number;
  partial_bills: number;
  open_bills: number;
  paid_cents: number;
  balance_cents: number;
  refunded_cents: number;
};

function derivePaymentStatus(row: RawDeliveryReportRow): DeliveryReportPaymentStatus {
  const billCount = Number(row.bill_count || 0);
  const paidCents = Number(row.paid_cents || 0);
  const balanceCents = Number(row.balance_cents || 0);
  if (billCount === 0) return balanceCents > 0 ? 'unpaid' : 'paid';
  const openBills = Number(row.open_bills || 0);
  const paidBills = Number(row.paid_bills || 0);
  const refundedBills = Number(row.refunded_bills || 0);
  const partiallyRefundedBills = Number(row.partially_refunded_bills || 0);
  const partialBills = Number(row.partial_bills || 0);
  if (balanceCents > 0) {
    return paidCents > 0 || paidBills > 0 || partialBills > 0 ? 'partial' : 'unpaid';
  }
  if (refundedBills === billCount) return 'refunded';
  if (partiallyRefundedBills > 0 || refundedBills > 0) return 'partially_refunded';
  if (openBills === 0 && paidBills > 0) return 'paid';
  return paidCents > 0 ? 'paid' : 'unpaid';
}

export function buildDeliveryReportData(
  db: ReturnType<typeof getDatabase>,
  input: DeliveryReportScopeInput,
): DeliveryReportData {
  const minorFactor = getCurrencyMinorUnitFactor(getTenantCurrency(db));
  const completedOnly = Boolean(input.completedOnly);

  let scopeType: DeliveryReportData['scopeType'];
  let businessDate: string | null = null;
  let businessDayNumber: number | null = null;
  let zNumber: number | null = null;
  let periodStart: string;
  let periodEnd: string;
  let scopeSql: string;
  let scopeParams: Array<number | string>;

  const resolveBusinessDayScope = (dayId: number, linkedZNumber: number | null = null) => {
    const day = db
      .prepare('SELECT id, day_number, opened_at, closed_at FROM business_days WHERE id = ?')
      .get(dayId) as
      | { id: number; day_number: number; opened_at: string; closed_at: string | null }
      | undefined;
    if (!day) {
      throw new DeliveryReportError('Business day not found', 404);
    }
    const sameSecondAsPriorClose = db
      .prepare(
        "SELECT 1 FROM business_days WHERE id < ? AND status = 'closed' AND closed_at = ? LIMIT 1",
      )
      .get(day.id, day.opened_at);
    const asOf = day.closed_at || now();
    const windowStart = sameSecondAsPriorClose ? addOneSecondSqlTimestamp(day.opened_at) : day.opened_at;
    const windowEnd = addOneSecondSqlTimestamp(asOf);
    scopeType = 'business_day';
    businessDayNumber = day.day_number;
    zNumber = linkedZNumber;
    periodStart = day.opened_at;
    periodEnd = asOf;
    scopeSql = `(
      EXISTS (
        SELECT 1 FROM bills b
        WHERE b.order_id = o.id
          AND b.paid_at IS NOT NULL
          AND ${SETTLED_BUSINESS_DAY_SQL} = ?
      )
      OR (
        NOT EXISTS (
          SELECT 1 FROM bills b
          WHERE b.order_id = o.id
            AND b.paid_at IS NOT NULL
            AND ${SETTLED_BUSINESS_DAY_SQL} IS NOT NULL
        )
        AND o.created_at >= ?
        AND o.created_at < ?
      )
    )`;
    scopeParams = [day.id, windowStart, windowEnd];
  };

  if (input.businessDayId !== undefined) {
    resolveBusinessDayScope(input.businessDayId);
  } else if (input.closureId !== undefined) {
    const closure = db
      .prepare(
        'SELECT id, business_date, business_day_id, period_start, period_end, z_number FROM cash_closures WHERE id = ?',
      )
      .get(input.closureId) as
      | {
          id: number;
          business_date: string;
          business_day_id: number | null;
          period_start: string;
          period_end: string;
          z_number: number | null;
        }
      | undefined;
    if (!closure) {
      throw new DeliveryReportError('Cash closure not found', 404);
    }
    businessDate = closure.business_date;
    zNumber = closure.z_number;
    if (closure.business_day_id != null) {
      resolveBusinessDayScope(closure.business_day_id, closure.z_number);
    } else {
      scopeType = 'closure';
      periodStart = closure.period_start;
      periodEnd = closure.period_end;
      scopeSql = 'o.created_at >= ? AND o.created_at < ?';
      scopeParams = [periodStart, addOneSecondSqlTimestamp(periodEnd)];
    }
  } else if (input.date !== undefined) {
    const [windowStart, windowEnd] = dayBoundsInTimezone(
      input.date,
      tenantTimezone(),
      tenantBusinessDayStartTime(db),
    );
    scopeType = 'date';
    businessDate = input.date;
    periodStart = windowStart;
    periodEnd = windowEnd;
    scopeSql = 'o.created_at >= ? AND o.created_at < ?';
    scopeParams = [windowStart, windowEnd];
  } else {
    throw new DeliveryReportError('A business_day_id, closure_id, or date is required', 400);
  }

  const whereClauses = [
    "o.type = 'delivery'",
    "o.status != 'cancelled'",
    'o.delivery_mode = ?',
    scopeSql!,
  ];
  const whereParams: Array<number | string> = [input.deliveryMode, ...scopeParams!];
  if (completedOnly) {
    whereClauses.push("o.status = 'completed'");
  }

  const rows = db
    .prepare(
      `
      WITH selected_orders AS (
        SELECT o.id
        FROM orders o
        WHERE ${whereClauses.join(' AND ')}
      ),
      bill_refunds AS (
        SELECT r.bill_id, COALESCE(SUM(r.amount_cents), 0) AS refunded_cents
        FROM refunds r
        JOIN bills b ON b.id = r.bill_id
        WHERE b.order_id IN (SELECT id FROM selected_orders)
        GROUP BY r.bill_id
      ),
      order_billing AS (
        SELECT
          b.order_id,
          COUNT(*) AS bill_count,
          MIN(b.bill_number) AS first_bill_number,
          SUM(CASE WHEN b.payment_status = 'paid' THEN 1 ELSE 0 END) AS paid_bills,
          SUM(CASE WHEN b.payment_status = 'refunded' THEN 1 ELSE 0 END) AS refunded_bills,
          SUM(CASE WHEN b.payment_status = 'partially_refunded' THEN 1 ELSE 0 END) AS partially_refunded_bills,
          SUM(CASE WHEN b.payment_status IN ('partial', 'partially_paid') THEN 1 ELSE 0 END) AS partial_bills,
          SUM(CASE WHEN b.payment_status NOT IN ('paid', 'refunded') AND COALESCE(b.balance, b.total, 0) > 0 THEN 1 ELSE 0 END) AS open_bills,
          COALESCE(SUM(CAST(ROUND(COALESCE(b.paid_amount, 0) * ?) AS INTEGER)), 0) AS paid_cents,
          COALESCE(SUM(
            CASE
              WHEN b.payment_status NOT IN ('paid', 'refunded') AND COALESCE(b.balance, b.total, 0) > 0
              THEN CAST(ROUND(COALESCE(b.balance, b.total, 0) * ?) AS INTEGER)
              ELSE 0
            END
          ), 0) AS balance_cents,
          COALESCE(SUM(COALESCE(br.refunded_cents, 0)), 0) AS refunded_cents
        FROM bills b
        LEFT JOIN bill_refunds br ON br.bill_id = b.id
        WHERE b.order_id IN (SELECT id FROM selected_orders)
        GROUP BY b.order_id
      )
      SELECT
        o.id,
        o.order_number,
        o.status,
        o.created_at,
        o.delivery_customer_name,
        o.delivery_customer_phone,
        o.delivery_courier_name,
        o.delivery_zone_name,
        o.delivery_address,
        COALESCE(o.delivery_charge, 0) AS delivery_charge,
        COALESCE(o.total, 0) AS total,
        c.name AS linked_customer_name,
        c.phone AS linked_customer_phone,
        COALESCE(ob.bill_count, 0) AS bill_count,
        ob.first_bill_number,
        COALESCE(ob.paid_bills, 0) AS paid_bills,
        COALESCE(ob.refunded_bills, 0) AS refunded_bills,
        COALESCE(ob.partially_refunded_bills, 0) AS partially_refunded_bills,
        COALESCE(ob.partial_bills, 0) AS partial_bills,
        COALESCE(ob.open_bills, 0) AS open_bills,
        COALESCE(ob.paid_cents, 0) AS paid_cents,
        CASE
          WHEN COALESCE(ob.bill_count, 0) = 0 AND COALESCE(o.total, 0) > 0
          THEN CAST(ROUND(COALESCE(o.total, 0) * ?) AS INTEGER)
          ELSE COALESCE(ob.balance_cents, 0)
        END AS balance_cents,
        COALESCE(ob.refunded_cents, 0) AS refunded_cents
      FROM orders o
      LEFT JOIN customers c ON c.id = o.customer_id
      LEFT JOIN order_billing ob ON ob.order_id = o.id
      WHERE o.id IN (SELECT id FROM selected_orders)
      ORDER BY o.created_at ASC, o.id ASC
    `,
    )
    .all(...whereParams, minorFactor, minorFactor, minorFactor) as RawDeliveryReportRow[];

  const toCents = (value: number) => Math.round((Number(value) || 0) * minorFactor);
  const courierMap = new Map<string, DeliveryReportCourierSummary>();

  let completedCount = 0;
  let deliveryChargeCents = 0;
  let orderTotalCents = 0;
  let collectedCents = 0;
  let refundedCents = 0;
  let pendingCents = 0;

  const orders: DeliveryReportOrderItem[] = rows.map((row) => {
    const paymentStatus = derivePaymentStatus(row);
    const feeCents = toCents(row.delivery_charge);
    const totalCents = toCents(row.total);
    const paidCents = Number(row.paid_cents || 0);
    const rowRefundedCents = Number(row.refunded_cents || 0);
    const balanceCents = Number(row.balance_cents || 0);
    const courierName = (row.delivery_courier_name ?? '').trim() || null;

    if (row.status === 'completed') completedCount += 1;
    deliveryChargeCents += feeCents;
    orderTotalCents += totalCents;
    collectedCents += paidCents;
    refundedCents += rowRefundedCents;
    pendingCents += balanceCents;

    if (courierName) {
      const key = courierName.toLowerCase();
      const existing = courierMap.get(key) ?? {
        courierName,
        orderCount: 0,
        deliveryChargeCents: 0,
        totalCents: 0,
        pendingCents: 0,
      };
      existing.orderCount += 1;
      existing.deliveryChargeCents += feeCents;
      existing.totalCents += totalCents;
      existing.pendingCents += balanceCents;
      courierMap.set(key, existing);
    }

    return {
      id: row.id,
      orderNumber: String(row.order_number ?? ''),
      billNumber: row.first_bill_number ?? null,
      status: row.status,
      paymentStatus,
      createdAt: String(row.created_at ?? ''),
      customerName: (row.delivery_customer_name ?? '').trim() || row.linked_customer_name || null,
      customerPhone:
        (row.delivery_customer_phone ?? '').trim() || row.linked_customer_phone || null,
      courierName,
      zoneName: (row.delivery_zone_name ?? '').trim() || null,
      address: (row.delivery_address ?? '').trim() || null,
      deliveryChargeCents: feeCents,
      totalCents,
      paidCents,
      refundedCents: rowRefundedCents,
      netCollectedCents: paidCents - rowRefundedCents,
      balanceCents,
    };
  });

  const byCourier = [...courierMap.values()].sort(
    (a, b) =>
      b.orderCount - a.orderCount ||
      b.totalCents - a.totalCents ||
      a.courierName.localeCompare(b.courierName),
  );

  return {
    deliveryMode: input.deliveryMode,
    scopeType: scopeType!,
    businessDate,
    businessDayNumber,
    zNumber,
    periodStart: periodStart!,
    periodEnd: periodEnd!,
    printedAt: now(),
    completedOnly,
    orders,
    byCourier,
    totals: {
      orderCount: orders.length,
      completedCount,
      deliveryChargeCents,
      orderTotalCents,
      collectedCents,
      refundedCents,
      netCollectedCents: collectedCents - refundedCents,
      pendingCents,
    },
  };
}
