/**
 * Shift-session enforcement gate (issue #279). Leaf module: route modules
 * (bills, cash-closures, cash-sessions) import from here so no require
 * cycle exists between them.
 */
import type { Request, Response, NextFunction } from 'express';
import { getDatabase, getSettingValue } from '../db';

function httpError(message: string, statusCode: number, diagnosticCode?: string): Error {
  return Object.assign(new Error(message), {
    statusCode,
    ...(diagnosticCode ? { diagnosticCode } : {}),
  });
}

export interface CashSessionRow {
  id: number;
  opened_by: string;
  opened_by_name: string;
  opened_at: string;
  opening_float_cents: number;
  status: 'open' | 'closed';
  closed_at: string | null;
  closed_by: string | null;
  closure_id: number | null;
  business_day_id?: number | null;
}

// NULL is reserved for rows written before session ownership was recorded.
// New cash activity outside a shift uses 0 so it cannot enter a later shift
// through the legacy timestamp fallback.
export const NO_CASH_SESSION_ID = 0;

export function isPerStaffShiftsEnabled(db?: ReturnType<typeof getDatabase>): boolean {
  if (db) {
    const row = db.prepare(`SELECT value FROM settings WHERE key = 'one_shift_per_staff'`).get() as
      | { value?: string }
      | undefined;
    return row?.value === 'true';
  }
  return getSettingValue('one_shift_per_staff') === 'true';
}

export function listOpenSessions(db: ReturnType<typeof getDatabase>): CashSessionRow[] {
  return db
    .prepare(`SELECT * FROM cash_sessions WHERE status = 'open' ORDER BY opened_at ASC, id ASC`)
    .all() as CashSessionRow[];
}

export function getOpenSession(
  db: ReturnType<typeof getDatabase>,
  userId?: string | null,
): CashSessionRow | undefined {
  if (!isPerStaffShiftsEnabled(db)) {
    return db.prepare(`SELECT * FROM cash_sessions WHERE status = 'open' LIMIT 1`).get() as
      | CashSessionRow
      | undefined;
  }
  const normalizedUserId = typeof userId === 'string' ? userId.trim() : '';
  if (!normalizedUserId) return undefined;
  return db
    .prepare(`SELECT * FROM cash_sessions WHERE status = 'open' AND opened_by = ? LIMIT 1`)
    .get(normalizedUserId) as CashSessionRow | undefined;
}

const BUILT_IN_PAYMENT_METHODS = new Set(['cash', 'card', 'wallet']);

/**
 * Effective-method check mirroring preparePaymentBatch (bills.ts) resolution:
 * builtins pass through, `custom` lines resolve via payment_method_id, other
 * names resolve case-insensitively. Anything unresolvable is not cash here —
 * the payment pipeline itself rejects it with 400, so the gate never masks
 * a validation error.
 */
export function isCashTender(db: ReturnType<typeof getDatabase>, payment: unknown): boolean {
  const rawMethod = (payment as { method?: unknown } | null)?.method;
  if (typeof rawMethod !== 'string') return false;
  const trimmed = rawMethod.trim();
  if (!trimmed) return false;
  const normalized = trimmed.toLowerCase();
  if (BUILT_IN_PAYMENT_METHODS.has(normalized)) return normalized === 'cash';
  const row = (
    normalized === 'custom'
      ? db
          .prepare('SELECT name FROM payment_methods WHERE id = ? AND is_active = 1')
          .get((payment as { payment_method_id?: unknown }).payment_method_id)
      : db
          .prepare(
            'SELECT name FROM payment_methods WHERE lower(trim(name)) = lower(?) AND is_active = 1',
          )
          .get(trimmed)
  ) as { name?: string } | undefined;
  return typeof row?.name === 'string' && row.name.trim().toLowerCase() === 'cash';
}

export interface OpenBusinessDaySummary {
  id: number;
  day_number: number;
}

export function getOpenBusinessDaySummary(
  db: ReturnType<typeof getDatabase>,
): OpenBusinessDaySummary | undefined {
  return db
    .prepare(`SELECT id, day_number FROM business_days WHERE status = 'open' ORDER BY id DESC LIMIT 1`)
    .get() as OpenBusinessDaySummary | undefined;
}

export function requireOpenBusinessDay(db: ReturnType<typeof getDatabase>): OpenBusinessDaySummary {
  const day = getOpenBusinessDaySummary(db);
  if (!day) {
    throw httpError(
      'No open business day: open a business day before operating the POS',
      409,
      'business_day_required',
    );
  }
  return day;
}

/**
 * Mandatory POS operational gate: a business day must be open first, then an
 * active shift (respecting `one_shift_per_staff`). Always enforced regardless
 * of `require_open_shift`.
 */
export function requireOpenDayAndShift(
  db: ReturnType<typeof getDatabase>,
  userId?: string | null,
): { businessDay: OpenBusinessDaySummary; session: CashSessionRow } {
  const businessDay = requireOpenBusinessDay(db);
  const session = getOpenSession(db, userId);
  if (!session) {
    throw httpError(
      'No open shift: open a shift before operating the POS',
      409,
      'cash_session_required',
    );
  }
  return { businessDay, session };
}

/**
 * Express middleware placed after `requirePermission` on POS write routes so
 * unauthenticated/unauthorized requests keep returning 401/403.
 */
export function requirePosDayAndShift(req: Request, res: Response, next: NextFunction): void {
  try {
    const db = getDatabase();
    const userId = String((req as Request & { user?: { userId?: string } }).user?.userId || '');
    requireOpenDayAndShift(db, userId);
    next();
  } catch (error: unknown) {
    const status =
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 409;
    const diagnosticCode =
      typeof error === 'object' && error !== null && 'diagnosticCode' in error
        ? String((error as { diagnosticCode: unknown }).diagnosticCode)
        : undefined;
    const message =
      error instanceof Error ? error.message : 'Open a business day and shift before operating POS';
    res.status(status).json({
      error: message,
      ...(diagnosticCode ? { code: diagnosticCode, display_code: diagnosticCode } : {}),
    });
  }
}

/**
 * When the owner opted into `require_open_shift`, cash touching the drawer
 * needs an open session. Non-cash tenders are never gated. Missing setting
 * rows (pre-v90 upgrades) read as off.
 */
export function requireOpenSessionForCash(
  db: ReturnType<typeof getDatabase>,
  userId?: string | null,
): void {
  if (getSettingValue('require_open_shift') !== 'true') return;
  if (!getOpenSession(db, userId)) {
    throw httpError('No open shift: open a shift before taking cash', 409, 'cash_session_required');
  }
}

/**
 * Payment-line variant: gates when any line is effectively cash (see
 * isCashTender), so a custom method named "Cash" cannot bypass the gate.
 */
export function requireOpenSessionForCashTender(
  db: ReturnType<typeof getDatabase>,
  payments: unknown[],
  userId?: string | null,
): void {
  if (getSettingValue('require_open_shift') !== 'true') return;
  if (payments.some((line) => isCashTender(db, line)) && !getOpenSession(db, userId)) {
    throw httpError('No open shift: open a shift before taking cash', 409, 'cash_session_required');
  }
}
