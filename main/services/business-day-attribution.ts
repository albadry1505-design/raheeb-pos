import type { getDatabase } from '../db';

type Database = ReturnType<typeof getDatabase>;

// Zero marks events recorded outside a manual day. NULL still identifies legacy data.
export const NO_BUSINESS_DAY_ID = 0;

export function openBusinessDayId(db: Database): number | null {
  const day = db.prepare("SELECT id FROM business_days WHERE status = 'open'").get() as
    | { id: number }
    | undefined;
  return day?.id ?? null;
}

export function isBusinessDayClosed(db: Database, id: number): boolean {
  return !db.prepare("SELECT 1 FROM business_days WHERE id = ? AND status = 'open'").get(id);
}

export function manualDayForLegacyPayment(
  db: Database,
  lineTimestamp: string | null,
  settledAt: string | null,
  createdAt: string | null,
): { id: number; status: string } | undefined {
  // A legacy payment on a shared closing/opening second belongs to the earlier day.
  return db.prepare(`
    WITH payment_time AS (
      SELECT COALESCE(datetime(?), datetime(?), datetime(?)) AS recorded_at
    )
    SELECT bd.id, bd.status
    FROM business_days bd CROSS JOIN payment_time p
    WHERE bd.opened_at <= p.recorded_at
      AND (bd.closed_at IS NULL OR bd.closed_at >= p.recorded_at)
    ORDER BY bd.id
    LIMIT 1
  `).get(lineTimestamp, settledAt, createdAt) as { id: number; status: string } | undefined;
}

export function businessDayForSession(db: Database, sessionId: number): number | null {
  const session = db
    .prepare('SELECT business_day_id FROM cash_sessions WHERE id = ?')
    .get(sessionId) as
    | { business_day_id: number | null }
    | undefined;
  return session ? session.business_day_id : openBusinessDayId(db);
}

export interface ManualDayWindow {
  dayId: number;
  start: string;
  end: string;
}

/** The direct owner takes precedence over session ownership and legacy timestamps. */
export function manualDayPredicate(owner: string, timestamp: string): string {
  return `(${owner} = @dayId OR (${owner} IS NULL AND ${timestamp} >= @start AND ${timestamp} < @end))`;
}

// Before settlement ownership was stored, the final payment's shift identifies its day.
export const SETTLED_BUSINESS_DAY_SQL = `COALESCE(b.settled_business_day_id, (
  SELECT cs.business_day_id
  FROM cash_sessions cs
  WHERE cs.id = CAST(CASE WHEN json_valid(b.payment_details) THEN
    CASE WHEN json_type(b.payment_details) = 'array'
      THEN json_extract(b.payment_details, '$[#-1].cash_session_id')
      ELSE json_extract(b.payment_details, '$.cash_session_id') END
  END AS INTEGER)
    AND b.paid_at >= cs.opened_at
    AND (cs.closed_at IS NULL OR b.paid_at <= cs.closed_at)
))`;

export function settledBillWindowSql(manualDay: boolean): string {
  return manualDay
    ? `b.paid_at IS NOT NULL AND ${manualDayPredicate(SETTLED_BUSINESS_DAY_SQL, 'b.paid_at')}`
    : 'b.paid_at >= @start AND b.paid_at < @end';
}
