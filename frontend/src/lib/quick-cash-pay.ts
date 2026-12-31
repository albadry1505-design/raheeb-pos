import api, { createOperationReference, operationHeaders } from '@/lib/api';
import { classifyOrderRequestFailure } from '@/lib/order-attempt';
import { createPaymentIdempotencyKey } from '@/lib/payment-idempotency';
import { isBillPayableForCheckout } from '@/lib/order-payment-state';
import type { Bill } from '@/lib/types';

export type QuickCashBillResult =
  | {
      ok: true;
      bill: Bill;
      loyaltyPointsEarned: number;
    }
  | {
      ok: false;
      fallbackToModal: boolean;
      bill: Bill | null;
      reasonCode?: string | null;
      displayCode?: string | null;
      error?: unknown;
    };

/**
 * Generates (or reuses) a payable bill for an existing order and settles its
 * remaining balance in full with Cash via a single idempotent payment call.
 *
 * When the backend rejects payment due to a gate or validation rule (such as
 * `KITCHEN_ITEMS_UNDELIVERED` or `cash_session_required`), returns
 * `fallbackToModal: true` with the bill so the caller can open `PaymentModal`.
 */
const QUICK_CASH_KEY_PREFIX = 'flocafe_quick_cash_attempt_v1:';

interface StoredQuickCashAttempt {
  billId: number;
  key: string;
  operationId: string;
  customerId: string | number | null;
  createdAt: number;
}

function getSessionStorageSafe(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function getQuickCashAttemptStorageKey(userId: string | number | null | undefined, billId: number): string {
  return `${QUICK_CASH_KEY_PREFIX}${String(userId ?? 'anonymous')}:${billId}`;
}

function loadQuickCashAttempt(
  storage: Storage | null,
  storageKey: string,
): StoredQuickCashAttempt | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredQuickCashAttempt>;
    if (!parsed || typeof parsed.key !== 'string' || !parsed.key || typeof parsed.operationId !== 'string') {
      return null;
    }
    return {
      billId: Number(parsed.billId),
      key: parsed.key,
      operationId: parsed.operationId,
      customerId: parsed.customerId ?? null,
      createdAt: Number(parsed.createdAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

function saveQuickCashAttempt(
  storage: Storage | null,
  storageKey: string,
  attempt: StoredQuickCashAttempt,
): void {
  if (!storage) return;
  try {
    storage.setItem(storageKey, JSON.stringify(attempt));
  } catch {
    // Ignore storage quota/availability failures; in-flight call still proceeds.
  }
}

function clearQuickCashAttempt(storage: Storage | null, storageKey: string): void {
  if (!storage) return;
  try {
    storage.removeItem(storageKey);
  } catch {
    // Ignore storage cleanup errors.
  }
}

export async function quickPayExistingOrderWithCash(params: {
  orderId: number;
  existingBill?: Bill | null;
  expectedBalance?: number;
  customerId?: string | number | null;
  userId?: string | number | null;
  headers?: Record<string, string>;
}): Promise<QuickCashBillResult> {
  const { orderId, existingBill, customerId, userId, headers } = params;
  const freshOperationId = createOperationReference();

  let targetBill: Bill | null =
    existingBill && isBillPayableForCheckout(existingBill) && !existingBill.split_group_id
      ? existingBill
      : null;

  if (!targetBill) {
    try {
      const { data } = await api.post(
        '/bills/generate',
        { order_id: orderId },
        {
          headers: {
            ...headers,
            ...operationHeaders(freshOperationId),
          },
        },
      );
      targetBill = (data?.bill as Bill) ?? null;
    } catch (error) {
      return {
        ok: false,
        fallbackToModal: false,
        bill: null,
        error,
      };
    }
  }

  if (!targetBill) {
    return {
      ok: false,
      fallbackToModal: false,
      bill: null,
    };
  }
  if (!isBillPayableForCheckout(targetBill) || targetBill.split_group_id) {
    return {
      ok: false,
      fallbackToModal: false,
      bill: targetBill,
    };
  }

  const storage = getSessionStorageSafe();
  const attemptStorageKey = getQuickCashAttemptStorageKey(userId, targetBill.id);
  const effectiveCustomerId = targetBill.customer_id ?? customerId ?? null;
  const existingAttempt = loadQuickCashAttempt(storage, attemptStorageKey);
  const sameAttempt =
    existingAttempt &&
    String(existingAttempt.billId) === String(targetBill.id) &&
    String(existingAttempt.customerId ?? '') === String(effectiveCustomerId ?? '');
  const paymentKey = sameAttempt ? existingAttempt.key : createPaymentIdempotencyKey();
  const operationId = sameAttempt ? existingAttempt.operationId : freshOperationId || createOperationReference();

  saveQuickCashAttempt(storage, attemptStorageKey, {
    billId: targetBill.id,
    key: paymentKey,
    operationId: operationId || '',
    customerId: effectiveCustomerId,
    createdAt: Date.now(),
  });

  try {
    const res = await api.post(
      `/bills/${targetBill.id}/payment`,
      {
        method: 'cash',
        expected_balance: params.expectedBalance ?? Number(targetBill.balance),
        ...(effectiveCustomerId != null ? { customer_id: effectiveCustomerId } : {}),
      },
      {
        headers: {
          ...headers,
          'Idempotency-Key': paymentKey,
          ...operationHeaders(operationId),
        },
      },
    );
    const paidBill = (res.data?.bill as Bill | undefined) ?? null;
    if (paidBill && (paidBill.payment_status === 'paid' ||
      (paidBill.payment_status === 'partially_refunded' && Number(paidBill.balance) === 0))) {
      clearQuickCashAttempt(storage, attemptStorageKey);
      return {
        ok: true,
        bill: paidBill,
        loyaltyPointsEarned: res.data?.loyaltyPointsEarned > 0 ? res.data.loyaltyPointsEarned : 0,
      };
    }
    return {
      ok: false,
      fallbackToModal: true,
      bill: paidBill ?? targetBill,
    };
  } catch (error) {
    const failure = classifyOrderRequestFailure(error, {
      operation: 'payment.create',
      correlationId: operationId || '',
    });
    if (failure.trusted && failure.outcome === 'not_applied') {
      clearQuickCashAttempt(storage, attemptStorageKey);
    }
    const fallbackToModal = Boolean(
      targetBill && failure.displayCode !== 'order_cancelled' && failure.displayCode !== 'balance_changed' &&
      ((failure.trusted && failure.outcome === 'not_applied') ||
        failure.displayCode === 'kitchen_undelivered' ||
        failure.displayCode === 'cash_session_required' ||
        failure.reasonCode === 'payment.invalid'),
    );
    return {
      ok: false,
      fallbackToModal,
      bill: targetBill,
      reasonCode: failure.reasonCode,
      displayCode: failure.displayCode,
      error,
    };
  }
}
