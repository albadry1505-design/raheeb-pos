/**
 * Day-close guards and shared shift-close unpaid queries. Leaf module: no
 * route imports, so cash-closures and cash-sessions can both depend on it.
 */
import {
  getDatabase,
  getSettingValue,
  localDateInTimezone,
  parseDbTimestamp,
  tenantBusinessDayStartTime,
} from '../db';
import { getCurrencyMinorUnitFactor, resolveRegionalSnapshot } from '../countries';
import { getTenantCurrency } from './refund';
import { listOpenSessions, type CashSessionRow } from './shift-session-gate';

function tenantTimezone(): string {
  return resolveRegionalSnapshot({
    country: getSettingValue('country') ?? undefined,
    currency: getSettingValue('currency') ?? undefined,
    timezone: getSettingValue('timezone') ?? undefined,
  }).timezone;
}

/** Tenant-local business date when the shift was opened. */
export function sessionBusinessDate(
  db: ReturnType<typeof getDatabase>,
  session: Pick<CashSessionRow, 'opened_at'>,
): string {
  return localDateInTimezone(
    parseDbTimestamp(session.opened_at),
    tenantTimezone(),
    tenantBusinessDayStartTime(db),
  );
}

/** All open shifts that must close before day-close for `businessDate`. */
export function openSessionsBlockingDayClose(
  db: ReturnType<typeof getDatabase>,
  businessDate: string,
): CashSessionRow[] {
  return listOpenSessions(db).filter((session) => sessionBusinessDate(db, session) <= businessDate);
}

/** Open shift that must close before day-close for `businessDate`, if any. */
export function openSessionBlockingDayClose(
  db: ReturnType<typeof getDatabase>,
  businessDate: string,
): CashSessionRow | undefined {
  return openSessionsBlockingDayClose(db, businessDate)[0];
}

export interface ShiftUnpaidOrderSample {
  order_id: number;
  order_number: string;
  bill_id: number | null;
  bill_number: string;
  status: string;
  payment_status: string;
  total: number;
  balance: number;
  balance_cents: number;
  created_at: string;
  has_bill: boolean;
}

export interface ShiftUnpaidInWindowSummary {
  count: number;
  bill_count: number;
  order_count: number;
  unbilled_order_count: number;
  pending_cents: number;
  sample: ShiftUnpaidOrderSample[];
}

const OPEN_UNPAID_ENTRIES_CTE = `
  WITH open_entries AS (
    SELECT
      o.id AS order_id,
      o.order_number AS order_number,
      b.id AS bill_id,
      COALESCE(b.bill_number, '') AS bill_number,
      o.status AS status,
      COALESCE(b.payment_status, 'unpaid') AS payment_status,
      COALESCE(b.total, 0) AS total,
      COALESCE(b.balance, b.total, 0) AS balance,
      CAST(ROUND(COALESCE(b.balance, b.total, 0) * ?) AS INTEGER) AS balance_cents,
      b.created_at AS created_at,
      1 AS has_bill
    FROM bills b
    JOIN orders o ON o.id = b.order_id
    WHERE b.payment_status NOT IN ('paid', 'refunded')
      AND o.status != 'cancelled'
      AND COALESCE(b.balance, b.total, 0) > 0
    UNION ALL
    SELECT
      o.id AS order_id,
      o.order_number AS order_number,
      NULL AS bill_id,
      '' AS bill_number,
      o.status AS status,
      'unpaid' AS payment_status,
      COALESCE(o.total, 0) AS total,
      COALESCE(o.total, 0) AS balance,
      CAST(ROUND(COALESCE(o.total, 0) * ?) AS INTEGER) AS balance_cents,
      o.created_at AS created_at,
      0 AS has_bill
    FROM orders o
    WHERE o.status != 'cancelled'
      AND COALESCE(o.total, 0) > 0
      AND NOT EXISTS (SELECT 1 FROM bills existing_bill WHERE existing_bill.order_id = o.id)
  )
`;

function queryUnpaidOpenEntries(
  db: ReturnType<typeof getDatabase>,
  filterSql: string,
  filterParams: unknown[],
): ShiftUnpaidInWindowSummary {
  const minorFactor = getCurrencyMinorUnitFactor(getTenantCurrency(db));
  const row = db
    .prepare(
      `
      ${OPEN_UNPAID_ENTRIES_CTE}
      SELECT
        COUNT(*) AS entry_count,
        COALESCE(SUM(has_bill), 0) AS bill_count,
        COUNT(DISTINCT order_id) AS order_count,
        COALESCE(SUM(CASE WHEN has_bill = 0 THEN 1 ELSE 0 END), 0) AS unbilled_order_count,
        COALESCE(SUM(balance_cents), 0) AS pending_cents
      FROM open_entries
      WHERE ${filterSql}
    `,
    )
    .get(minorFactor, minorFactor, ...filterParams) as {
    entry_count: number;
    bill_count: number;
    order_count: number;
    unbilled_order_count: number;
    pending_cents: number;
  };
  const sampleRows = db
    .prepare(
      `
      ${OPEN_UNPAID_ENTRIES_CTE}
      SELECT
        order_id,
        order_number,
        bill_id,
        bill_number,
        status,
        payment_status,
        total,
        balance,
        balance_cents,
        created_at,
        has_bill
      FROM open_entries
      WHERE ${filterSql}
      ORDER BY created_at DESC, COALESCE(bill_id, 0) DESC, order_id DESC
      LIMIT 5
    `,
    )
    .all(minorFactor, minorFactor, ...filterParams) as Array<
    Omit<ShiftUnpaidOrderSample, 'has_bill'> & { has_bill: number }
  >;
  const count = Number(row.entry_count || 0);
  return {
    count,
    bill_count: Number(row.bill_count || 0),
    order_count: Number(row.order_count || 0),
    unbilled_order_count: Number(row.unbilled_order_count || 0),
    pending_cents: Number(row.pending_cents || 0),
    sample: sampleRows.map((item) => ({
      order_id: Number(item.order_id),
      order_number: String(item.order_number || ''),
      bill_id: item.bill_id === null || item.bill_id === undefined ? null : Number(item.bill_id),
      bill_number: String(item.bill_number || ''),
      status: String(item.status || ''),
      payment_status: String(item.payment_status || ''),
      total: Number(item.total || 0),
      balance: Number(item.balance || 0),
      balance_cents: Number(item.balance_cents || 0),
      created_at: String(item.created_at || ''),
      has_bill: Boolean(item.has_bill),
    })),
  };
}

/**
 * Unpaid or partially-paid bills and legacy unbilled orders created during
 * [openedAt, end] - informational carry-over preview for shift/day close.
 */
export function shiftUnpaidBillsInWindow(
  db: ReturnType<typeof getDatabase>,
  openedAt: string,
  end: string,
): ShiftUnpaidInWindowSummary {
  return queryUnpaidOpenEntries(db, 'created_at >= ? AND created_at <= ?', [openedAt, end]);
}

export function unpaidBillsInDateRange(
  db: ReturnType<typeof getDatabase>,
  start: string,
  end: string,
): ShiftUnpaidInWindowSummary {
  return queryUnpaidOpenEntries(db, 'created_at >= ? AND created_at < ?', [start, end]);
}

/**
 * Open unpaid receivables created strictly before `beforeAt`, disjoint from
 * shiftUnpaidBillsInWindow([beforeAt, end]) so totals never double-count.
 */
export function findUnpaidCarryoverSummary(
  db: ReturnType<typeof getDatabase>,
  beforeAt: string,
): ShiftUnpaidInWindowSummary {
  return queryUnpaidOpenEntries(db, 'created_at < ?', [beforeAt]);
}

export function findUnpaidInShiftOrders(
  db: ReturnType<typeof getDatabase>,
  session: Pick<CashSessionRow, 'opened_at'>,
  asOf: string,
): ShiftUnpaidInWindowSummary {
  return shiftUnpaidBillsInWindow(db, session.opened_at, asOf);
}
