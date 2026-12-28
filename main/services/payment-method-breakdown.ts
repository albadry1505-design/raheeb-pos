import { dayBoundsInTimezone, getDatabase, tenantBusinessDayStartTime } from '../db';
import { getCurrencyMinorUnitFactor } from '../countries';
import { tenantTimezone } from './cash-drawer-movements';
import { getTenantCurrency } from './refund';
import { settledBillWindowSql } from './business-day-attribution';

export interface PaymentMethodRow {
  method: string;
  count: number;
  total: number;
}

/**
 * Shared by reports (financial-summary, summary, sales, daily-stats, daily-sales-export)
 * and cash-closure snapshots; boolean flags default to false.
 *
 * `keyByPaidAt` applies to settlement-based reports: a bill paid in
 * installments carries one `timestamp` per payment line, so keying lines
 * by their own timestamp would scatter one bill's cash across several
 * business days while gross/staff/tax (all keyed by `b.paid_at`) land on
 * the settlement day. Cashflow reports can retain the per-line date: a
 * partial payment belongs to the day it was taken.
 */
export interface PaymentMethodBreakdownOptions {
  /** Day-based calls: tenant-local business date(s). Ignored when explicitWindow is set. */
  startDate?: string;
  endDate?: string;
  paidOnly?: boolean;
  excludeCancelledOrders?: boolean;
  attributeRefundsToBillDate?: boolean;
  keyByPaidAt?: boolean;
  /** Raw timestamp window for session attribution (#279). */
  explicitWindow?: [string, string];
  manualBusinessDayId?: number;
}

const NUMERIC_JSON_AMOUNT_PREDICATE = (expr: string) =>
  `(typeof(${expr}) IN ('integer', 'real') OR (typeof(${expr}) = 'text' AND trim(${expr}) != '' AND trim(${expr}) NOT GLOB '*[^0-9.+-]*' AND trim(${expr}) NOT GLOB '*.*.*' AND (CAST(${expr} AS REAL) != 0 OR trim(${expr}) IN ('0', '0.0', '0.00', '0.000', '-0', '+0'))))`;

function settledPaymentMethodBreakdown(
  db: ReturnType<typeof getDatabase>,
  start: string,
  end: string,
  minorFactor: number,
  excludeCancelledOrders: boolean,
  attributeRefundsToBillDate: boolean,
  dayId?: number,
): PaymentMethodRow[] {
  const refundBranch = attributeRefundsToBillDate
    ? `SELECT r.method, -r.amount_cents FROM refunds r JOIN settled s ON s.id = r.bill_id`
    : `SELECT r.method, -r.amount_cents FROM refunds r
       LEFT JOIN bills b ON b.id = r.bill_id
       LEFT JOIN orders o ON o.id = b.order_id
       WHERE r.created_at >= @start AND r.created_at < @end
         AND (@excludeCancelled = 0 OR COALESCE(o.status, '') != 'cancelled')`;
  return db.prepare(`
    WITH settled AS (
      SELECT b.id, b.payment_details, CAST(ROUND(COALESCE(b.paid_amount, 0) * @factor) AS INTEGER) AS paid
      FROM bills b
      LEFT JOIN orders o ON o.id = b.order_id
      WHERE ${settledBillWindowSql(dayId !== undefined)}
        AND (@excludeCancelled = 0 OR COALESCE(o.status, '') != 'cancelled')
    ), raw_payments AS (
      SELECT s.id, COALESCE(NULLIF(trim(pm.name), ''), NULLIF(trim(json_extract(j.value, '$.method')), ''), 'unknown') AS method,
        json_extract(j.value, '$.amount') AS amount
      FROM settled s
      JOIN json_each(CASE WHEN json_valid(s.payment_details) THEN
        CASE json_type(s.payment_details)
          WHEN 'array' THEN s.payment_details
          WHEN 'object' THEN json_array(json(s.payment_details))
          ELSE '[]' END
        ELSE '[]' END) j ON j.type = 'object'
      LEFT JOIN payment_methods pm ON pm.id = CAST(json_extract(j.value, '$.payment_method_id') AS INTEGER)
    ), payments AS (
      SELECT id, method, CAST(ROUND(CAST(amount AS REAL) * @factor) AS INTEGER) AS minor
      FROM raw_payments
      WHERE ${NUMERIC_JSON_AMOUNT_PREDICATE('amount')}
    ), payment_totals AS (
      SELECT id, SUM(minor) AS minor FROM payments GROUP BY id
    ), entries AS (
      SELECT method, minor FROM payments
      UNION ALL
      SELECT 'unknown', s.paid - COALESCE(p.minor, 0)
      FROM settled s LEFT JOIN payment_totals p ON p.id = s.id
      WHERE s.paid != COALESCE(p.minor, 0)
      UNION ALL
      ${refundBranch}
    )
    SELECT CASE WHEN lower(trim(method)) IN ('cash', 'card', 'wallet') THEN lower(trim(method))
      ELSE COALESCE(NULLIF(trim(MIN(method)), ''), 'unknown') END AS method,
      COUNT(*) AS count, CAST(SUM(minor) AS REAL) / @factor AS total
    FROM entries
    GROUP BY lower(trim(method))
    ORDER BY total DESC
  `).all({ start, end, factor: minorFactor, excludeCancelled: excludeCancelledOrders ? 1 : 0, dayId }) as PaymentMethodRow[];
}

export function paymentMethodBreakdown(
  db: ReturnType<typeof getDatabase>,
  opts: PaymentMethodBreakdownOptions,
): PaymentMethodRow[] {
  const {
    startDate = '',
    endDate,
    paidOnly = false,
    excludeCancelledOrders = false,
    attributeRefundsToBillDate = false,
    keyByPaidAt = false,
    explicitWindow,
    manualBusinessDayId,
  } = opts;
  if (!explicitWindow && !startDate) {
    throw new Error('paymentMethodBreakdown requires startDate or explicitWindow');
  }
  const resolvedEndDate = endDate ?? startDate;
  const startTime = tenantBusinessDayStartTime(db);
  const [start, end] = explicitWindow ?? [
    dayBoundsInTimezone(startDate, tenantTimezone(), startTime)[0],
    dayBoundsInTimezone(resolvedEndDate, tenantTimezone(), startTime)[1],
  ];
  const minorFactor = getCurrencyMinorUnitFactor(getTenantCurrency(db));
  if (paidOnly && keyByPaidAt) {
    return settledPaymentMethodBreakdown(
      db,
      start,
      end,
      minorFactor,
      excludeCancelledOrders,
      attributeRefundsToBillDate,
      manualBusinessDayId,
    );
  }
  return db
    .prepare(
      `
    WITH payment_lines AS (
      SELECT b.paid_at, b.created_at, je.value AS line
      FROM bills b
      LEFT JOIN orders o ON o.id = b.order_id
      JOIN json_each(CASE
        WHEN json_valid(b.payment_details) AND json_type(b.payment_details) = 'array'
          THEN b.payment_details
        WHEN json_valid(b.payment_details)
          THEN json_array(b.payment_details)
        ELSE '[]'
      END) je
      WHERE b.payment_details IS NOT NULL
        AND ((? = 1 AND ? = 1) OR b.created_at < ?)
        AND (b.paid_at IS NULL OR b.paid_at >= ?)
        AND (? = 0 OR b.paid_at IS NOT NULL)
        AND (? = 0 OR COALESCE(o.status, '') != 'cancelled')
        AND json_type(je.value) = 'object'
    ), normalized AS (
      SELECT
        COALESCE(NULLIF(json_extract(line, '$.method'), ''), 'unknown') AS method,
        CAST(json_extract(line, '$.payment_method_id') AS INTEGER) AS payment_method_id,
        json_extract(line, '$.amount') AS amount,
        COALESCE(
          datetime(NULLIF(CASE WHEN ? = 1 THEN NULL ELSE json_extract(line, '$.timestamp') END, '')),
          datetime(NULLIF(paid_at, '')),
          datetime(NULLIF(created_at, ''))
        ) AS payment_time
      FROM payment_lines
      UNION ALL
      SELECT r.method, NULL, -(CAST(r.amount_cents AS REAL) / ?),
        datetime(CASE WHEN ? = 1 THEN b.paid_at ELSE r.created_at END)
      FROM refunds r
      JOIN bills b ON b.id = r.bill_id
      LEFT JOIN orders o ON o.id = b.order_id
      WHERE (? = 0 OR COALESCE(o.status, '') != 'cancelled')
    )
    SELECT
      CASE
        WHEN lower(trim(COALESCE(pm.name, normalized.method))) IN ('cash', 'card', 'wallet')
          THEN lower(trim(COALESCE(pm.name, normalized.method)))
        ELSE COALESCE(NULLIF(trim(MIN(COALESCE(pm.name, normalized.method))), ''), 'unknown')
      END AS method,
      COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN ${NUMERIC_JSON_AMOUNT_PREDICATE('amount')} THEN CAST(amount AS REAL) ELSE 0 END), 0) AS total
    FROM normalized LEFT JOIN payment_methods pm ON pm.id = normalized.payment_method_id
    WHERE payment_time >= datetime(?) AND payment_time < datetime(?)
    GROUP BY lower(trim(COALESCE(pm.name, normalized.method)))
    ORDER BY total DESC
  `,
    )
    .all(
      keyByPaidAt ? 1 : 0,
      paidOnly ? 1 : 0,
      end,
      start,
      paidOnly ? 1 : 0,
      excludeCancelledOrders ? 1 : 0,
      keyByPaidAt ? 1 : 0,
      minorFactor,
      attributeRefundsToBillDate ? 1 : 0,
      excludeCancelledOrders ? 1 : 0,
      start,
      end,
    ) as PaymentMethodRow[];
}
