'use client';

import { useEffect, useRef, useState } from 'react';
import { CreditCard, Plus, Save, Trash2, Merge } from 'lucide-react';
import api from '@/lib/api';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { SettingsTabShell } from '@/components/settings/SettingsTabShell';
import { useTranslations } from 'use-intl';
import { useFormatDate } from '@/hooks/useFormatDate';
import type { CustomPaymentMethod } from '@/lib/payment-methods';

interface MergeRecord {
  id: number;
  source_name: string;
  target_name: string;
  affected_payments: number;
  merged_at: string;
}

export function PaymentMethodsSettings({
  isAdmin,
  canManagePaymentMethods = isAdmin,
}: {
  isAdmin: boolean;
  canManagePaymentMethods?: boolean;
}) {
  const t = useTranslations('settings');
  const tCommon = useTranslations('common');
  const tPos = useTranslations('pos');
  const { formatDate } = useFormatDate();

  const builtInMethods = [
    { key: 'cash', labelKey: 'methodCash' },
    { key: 'card', labelKey: 'methodCard' },
    { key: 'wallet', labelKey: 'loyaltyWallet' },
  ] as const;
  const [methods, setMethods] = useState<CustomPaymentMethod[]>([]);
  const [names, setNames] = useState<Record<number, string>>({});
  const [newName, setNewName] = useState('');
  const [mergeTargets, setMergeTargets] = useState<Record<number, string>>({});
  const [merges, setMerges] = useState<MergeRecord[]>([]);
  const [splitChecksEnabled, setSplitChecksEnabled] = useState(false);
  const [splitChecksSettingState, setSplitChecksSettingState] = useState<
    'loading' | 'ready' | 'error'
  >('loading');
  const [isSavingSplitChecks, setIsSavingSplitChecks] = useState(false);
  const splitChecksSaveEpochRef = useRef(0);
  const splitChecksSaveInFlightRef = useRef(false);

  const [requireOpenShift, setRequireOpenShift] = useState(false);
  const [requireOpenShiftSettingState, setRequireOpenShiftSettingState] = useState<
    'loading' | 'ready' | 'error'
  >('loading');
  const [isSavingRequireOpenShift, setIsSavingRequireOpenShift] = useState(false);
  const requireOpenShiftSaveEpochRef = useRef(0);
  const requireOpenShiftSaveInFlightRef = useRef(false);

  const [oneShiftPerStaff, setOneShiftPerStaff] = useState(false);
  const [oneShiftPerStaffSettingState, setOneShiftPerStaffSettingState] = useState<
    'loading' | 'ready' | 'error'
  >('loading');
  const [isSavingOneShiftPerStaff, setIsSavingOneShiftPerStaff] = useState(false);
  const oneShiftPerStaffSaveEpochRef = useRef(0);
  const oneShiftPerStaffSaveInFlightRef = useRef(false);

  const [cardTransactionIdRequired, setCardTransactionIdRequired] = useState(false);
  const [cardTransactionSettingState, setCardTransactionSettingState] = useState<
    'loading' | 'ready' | 'error'
  >('loading');
  const [isSavingCardTransactionIdRequired, setIsSavingCardTransactionIdRequired] = useState(false);
  const cardTransactionSaveEpochRef = useRef(0);
  const cardTransactionSaveInFlightRef = useRef(false);

  const loadBooleanSetting = async (
    key: string,
    saveInFlightRef: React.MutableRefObject<boolean>,
    saveEpochRef: React.MutableRefObject<number>,
    setValue: (v: boolean) => void,
    setState: (s: 'loading' | 'ready' | 'error') => void,
  ) => {
    if (saveInFlightRef.current) return;
    const epoch = saveEpochRef.current;
    setState('loading');
    try {
      const res = await api.get(`/settings/${key}`);
      if (saveInFlightRef.current || epoch !== saveEpochRef.current) return;
      setValue(res.data?.setting?.value === 'true');
      setState('ready');
    } catch {
      if (saveInFlightRef.current || epoch !== saveEpochRef.current) return;
      setState('error');
    }
  };

  const loadSplitChecksSetting = () =>
    loadBooleanSetting(
      'split_checks_enabled',
      splitChecksSaveInFlightRef,
      splitChecksSaveEpochRef,
      setSplitChecksEnabled,
      setSplitChecksSettingState,
    );

  const loadRequireOpenShiftSetting = () =>
    loadBooleanSetting(
      'require_open_shift',
      requireOpenShiftSaveInFlightRef,
      requireOpenShiftSaveEpochRef,
      setRequireOpenShift,
      setRequireOpenShiftSettingState,
    );

  const loadOneShiftPerStaffSetting = () =>
    loadBooleanSetting(
      'one_shift_per_staff',
      oneShiftPerStaffSaveInFlightRef,
      oneShiftPerStaffSaveEpochRef,
      setOneShiftPerStaff,
      setOneShiftPerStaffSettingState,
    );

  const loadCardTransactionSetting = () =>
    loadBooleanSetting(
      'card_transaction_id_required',
      cardTransactionSaveInFlightRef,
      cardTransactionSaveEpochRef,
      setCardTransactionIdRequired,
      setCardTransactionSettingState,
    );

  const load = async () => {
    const [methodsRes, historyRes] = await Promise.all([
      api.get('/payment-methods?include_inactive=true'),
      canManagePaymentMethods
        ? api.get('/payment-methods/merge-history').catch(() => ({ data: { merges: [] } }))
        : Promise.resolve({ data: { merges: [] } }),
      loadSplitChecksSetting(),
      loadRequireOpenShiftSetting(),
      loadOneShiftPerStaffSetting(),
      loadCardTransactionSetting(),
    ]);
    const rows = methodsRes.data.payment_methods || [];
    setMethods(rows);
    setNames(Object.fromEntries(rows.map((row: CustomPaymentMethod) => [row.id, row.name])));
    setMerges(historyRes.data.merges || []);
  };

  useEffect(() => {
    // oxlint-disable-next-line react-hooks/set-state-in-effect
    void load().catch(() => toast.error(t('loadFailed')));
  }, []); // oxlint-disable-line react-hooks/exhaustive-deps

  const looksLikeDeferredMethodName = (value: string) => {
    const normalized = value.trim().toLowerCase();
    if (!normalized) return false;
    return /(قيد الانتظار|معلق|معلّق|آجل|اجل|pending|unpaid|deferred|cod|pay later|on delivery)/i.test(
      normalized,
    );
  };

  const add = async () => {
    if (!canManagePaymentMethods) return;
    if (!newName.trim()) return;
    try {
      await api.post('/payment-methods', { name: newName });
      setNewName('');
      await load();
    } catch {
      toast.error(t('saveFailed'));
    }
  };

  const update = async (method: CustomPaymentMethod, changes: Record<string, unknown>) => {
    if (!canManagePaymentMethods) return;
    try {
      await api.put(`/payment-methods/${method.id}`, changes);
      await load();
    } catch {
      toast.error(t('saveFailed'));
    }
  };

  const remove = async (method: CustomPaymentMethod) => {
    if (!canManagePaymentMethods) return;
    if (!window.confirm(t('deletePaymentMethodConfirm'))) return;
    try {
      await api.delete(`/payment-methods/${method.id}`);
      await load();
    } catch {
      toast.error(t('saveFailed'));
    }
  };

  const merge = async (method: CustomPaymentMethod) => {
    if (!canManagePaymentMethods) return;
    const target = mergeTargets[method.id];
    if (!target) return;
    if (!window.confirm(t('mergePaymentMethodConfirm'))) return;
    try {
      await api.post(
        `/payment-methods/${method.id}/merge`,
        target === 'card'
          ? { target_type: 'card' }
          : { target_type: 'custom', target_id: Number(target) },
      );
      await load();
      toast.success(t('paymentMethodMerged'));
    } catch {
      toast.error(t('saveFailed'));
    }
  };

  return (
    <SettingsTabShell>
      <div
        data-setting-section="payment-methods"
        className="bg-card rounded-xl border border-border p-6"
      >
        <div className="flex items-center gap-2 mb-2">
          <CreditCard size={20} className="text-muted-foreground" />
          <h2 className="font-semibold text-foreground">{t('paymentMethods')}</h2>
        </div>
        <p className="text-sm text-muted-foreground mb-5">{t('paymentMethodsHint')}</p>
        <div className="rounded-lg border border-border divide-y">
          {builtInMethods.map((method) => (
            <div key={method.key} className="px-3 py-2 flex justify-between text-sm">
              <span>{tPos(method.labelKey)}</span>
              <span className="text-xs text-gray-400">{t('builtIn')}</span>
            </div>
          ))}
        </div>
        <div className="mt-5 space-y-3">
          {methods.map((method) => (
            <div key={method.id} className="rounded-lg border border-border p-3 space-y-2">
              <div className="flex gap-2 items-center">
                <input
                  disabled={!canManagePaymentMethods}
                  value={names[method.id] ?? method.name}
                  onChange={(e) => {
                    if (!canManagePaymentMethods) return;
                    setNames((old) => ({ ...old, [method.id]: e.target.value }));
                  }}
                  className="flex-1 px-3 py-2 text-sm border rounded-lg disabled:bg-muted disabled:cursor-not-allowed"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!canManagePaymentMethods || names[method.id] === method.name}
                  onClick={() => update(method, { name: names[method.id] })}
                >
                  <Save size={14} />
                </Button>
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    disabled={!canManagePaymentMethods}
                    checked={method.is_active}
                    onChange={(e) => update(method, { is_active: e.target.checked })}
                  />{' '}
                  {t('active')}
                </label>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!canManagePaymentMethods || Boolean(method.usage_count)}
                  onClick={() => remove(method)}
                >
                  <Trash2 size={14} />
                </Button>
              </div>
              {method.is_active && looksLikeDeferredMethodName(names[method.id] ?? method.name) && (
                <p
                  role="alert"
                  data-testid={`payment-method-pending-warning-${method.id}`}
                  className="rounded-md border border-amber-300/70 bg-amber-50/80 px-2.5 py-1.5 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200"
                >
                  {t('pendingPaymentMethodWarning')}
                </p>
              )}
              {Boolean(method.usage_count) && canManagePaymentMethods && (
                <div className="flex gap-2 items-center">
                  <select
                    value={mergeTargets[method.id] || ''}
                    onChange={(e) =>
                      setMergeTargets((old) => ({ ...old, [method.id]: e.target.value }))
                    }
                    className="flex-1 px-2 py-1.5 text-xs border rounded-md bg-card"
                  >
                    <option value="">{t('mergeInto')}…</option>
                    <option value="card">{tPos('methodCard')}</option>
                    {methods
                      .filter((target) => target.id !== method.id)
                      .map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.name}
                        </option>
                      ))}
                  </select>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!mergeTargets[method.id]}
                    onClick={() => merge(method)}
                  >
                    <Merge size={14} className="me-1" />
                    {t('merge')}
                  </Button>
                </div>
              )}
            </div>
          ))}
          {canManagePaymentMethods && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void add();
                  }}
                  placeholder={t('paymentMethodName')}
                  className="flex-1 px-3 py-2 text-sm border rounded-lg"
                />
                <Button onClick={add} disabled={!newName.trim()}>
                  <Plus size={14} className="me-1" />
                  {tCommon('add')}
                </Button>
              </div>
              {looksLikeDeferredMethodName(newName) && (
                <p
                  role="alert"
                  data-testid="new-payment-method-pending-warning"
                  className="rounded-md border border-amber-300/70 bg-amber-50/80 px-2.5 py-1.5 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200"
                >
                  {t('pendingPaymentMethodWarning')}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      <div
        data-setting-section="split-checks"
        className="bg-card rounded-xl border border-border p-6 flex items-center justify-between gap-4"
      >
        <div>
          <h2 className="font-semibold text-foreground">{t('splitChecks')}</h2>
          <p className="text-sm text-muted-foreground mt-1">{t('splitChecksHint')}</p>
        </div>
        {splitChecksSettingState === 'error' ? (
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs text-destructive">{t('loadFailed')}</span>
            <Button variant="outline" size="sm" onClick={() => void loadSplitChecksSetting()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <input
            type="checkbox"
            className="size-5 shrink-0 disabled:cursor-not-allowed"
            disabled={!isAdmin || splitChecksSettingState !== 'ready' || isSavingSplitChecks}
            checked={splitChecksEnabled}
            onChange={async (e) => {
              if (!isAdmin || isSavingSplitChecks || splitChecksSaveInFlightRef.current) return;
              const previousValue = splitChecksEnabled;
              const value = e.target.checked;
              splitChecksSaveEpochRef.current += 1;
              splitChecksSaveInFlightRef.current = true;
              setSplitChecksEnabled(value);
              setIsSavingSplitChecks(true);
              try {
                await api.put('/settings/split_checks_enabled', { value: String(value) });
                setSplitChecksEnabled(value);
                setSplitChecksSettingState('ready');
              } catch {
                setSplitChecksEnabled(previousValue);
                toast.error(t('saveFailed'));
              } finally {
                splitChecksSaveInFlightRef.current = false;
                setIsSavingSplitChecks(false);
              }
            }}
          />
        )}
      </div>

      <div
        data-setting-section="card-transaction-id"
        className="bg-card rounded-xl border border-border p-6 flex items-center justify-between gap-4"
      >
        <div>
          <h2 id="card-transaction-id-required-label" className="font-semibold text-foreground">
            {t('cardTransactionIdRequired')}
          </h2>
          <p id="card-transaction-id-required-hint" className="text-sm text-muted-foreground mt-1">
            {t('cardTransactionIdRequiredHint')}
          </p>
        </div>
        {cardTransactionSettingState === 'error' ? (
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs text-destructive">{t('loadFailed')}</span>
            <Button variant="outline" size="sm" onClick={() => void loadCardTransactionSetting()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <input
            id="card-transaction-id-required"
            type="checkbox"
            aria-labelledby="card-transaction-id-required-label"
            aria-describedby="card-transaction-id-required-hint"
            className="size-5 shrink-0 disabled:cursor-not-allowed"
            disabled={
              !isAdmin ||
              cardTransactionSettingState !== 'ready' ||
              isSavingCardTransactionIdRequired
            }
            checked={cardTransactionIdRequired}
            onChange={async (e) => {
              if (
                !isAdmin ||
                isSavingCardTransactionIdRequired ||
                cardTransactionSaveInFlightRef.current
              )
                return;
              const previousValue = cardTransactionIdRequired;
              const value = e.target.checked;
              cardTransactionSaveEpochRef.current += 1;
              cardTransactionSaveInFlightRef.current = true;
              setCardTransactionIdRequired(value);
              setIsSavingCardTransactionIdRequired(true);
              try {
                await api.put('/settings/card_transaction_id_required', { value: String(value) });
                setCardTransactionIdRequired(value);
                setCardTransactionSettingState('ready');
              } catch {
                setCardTransactionIdRequired(previousValue);
                toast.error(t('saveFailed'));
              } finally {
                cardTransactionSaveInFlightRef.current = false;
                setIsSavingCardTransactionIdRequired(false);
              }
            }}
          />
        )}
      </div>

      <div
        data-setting-section="require-open-shift"
        className="bg-card rounded-xl border border-border p-6 flex items-center justify-between gap-4"
      >
        <div>
          <h2 id="require-open-shift-label" className="font-semibold text-foreground">
            {t('requireOpenShift')}
          </h2>
          <p id="require-open-shift-hint" className="text-sm text-muted-foreground mt-1">
            {t('requireOpenShiftHint')}
          </p>
        </div>
        {requireOpenShiftSettingState === 'error' ? (
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs text-destructive">{t('loadFailed')}</span>
            <Button variant="outline" size="sm" onClick={() => void loadRequireOpenShiftSetting()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <input
            id="require-open-shift"
            type="checkbox"
            aria-labelledby="require-open-shift-label"
            aria-describedby="require-open-shift-hint"
            className="size-5 shrink-0 disabled:cursor-not-allowed"
            disabled={
              !isAdmin || requireOpenShiftSettingState !== 'ready' || isSavingRequireOpenShift
            }
            checked={requireOpenShift}
            onChange={async (e) => {
              if (!isAdmin || isSavingRequireOpenShift || requireOpenShiftSaveInFlightRef.current)
                return;
              const previousValue = requireOpenShift;
              const value = e.target.checked;
              requireOpenShiftSaveEpochRef.current += 1;
              requireOpenShiftSaveInFlightRef.current = true;
              setRequireOpenShift(value);
              setIsSavingRequireOpenShift(true);
              try {
                await api.put('/settings/require_open_shift', { value: String(value) });
                setRequireOpenShift(value);
                setRequireOpenShiftSettingState('ready');
              } catch {
                setRequireOpenShift(previousValue);
                toast.error(t('saveFailed'));
              } finally {
                requireOpenShiftSaveInFlightRef.current = false;
                setIsSavingRequireOpenShift(false);
              }
            }}
          />
        )}
      </div>

      <div
        data-setting-section="one-shift-per-staff"
        className="bg-card rounded-xl border border-border p-6 flex items-center justify-between gap-4"
      >
        <div>
          <h2 id="one-shift-per-staff-label" className="font-semibold text-foreground">
            {t('oneShiftPerStaff')}
          </h2>
          <p id="one-shift-per-staff-hint" className="text-sm text-muted-foreground mt-1">
            {t('oneShiftPerStaffHint')}
          </p>
          <p className="text-xs text-amber-600 dark:text-amber-400 mt-2">
            {t('oneShiftPerStaffSharedDrawerWarning')}
          </p>
        </div>
        {oneShiftPerStaffSettingState === 'error' ? (
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs text-destructive">{t('loadFailed')}</span>
            <Button variant="outline" size="sm" onClick={() => void loadOneShiftPerStaffSetting()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <input
            id="one-shift-per-staff"
            type="checkbox"
            aria-labelledby="one-shift-per-staff-label"
            aria-describedby="one-shift-per-staff-hint"
            className="size-5 shrink-0 disabled:cursor-not-allowed"
            disabled={
              !isAdmin || oneShiftPerStaffSettingState !== 'ready' || isSavingOneShiftPerStaff
            }
            checked={oneShiftPerStaff}
            onChange={async (e) => {
              if (!isAdmin || isSavingOneShiftPerStaff || oneShiftPerStaffSaveInFlightRef.current)
                return;
              const previousValue = oneShiftPerStaff;
              const value = e.target.checked;
              oneShiftPerStaffSaveEpochRef.current += 1;
              oneShiftPerStaffSaveInFlightRef.current = true;
              setOneShiftPerStaff(value);
              setIsSavingOneShiftPerStaff(true);
              try {
                await api.put('/settings/one_shift_per_staff', { value: String(value) });
                setOneShiftPerStaff(value);
                setOneShiftPerStaffSettingState('ready');
              } catch (err: unknown) {
                setOneShiftPerStaff(previousValue);
                const status = (err as { response?: { status?: number } })?.response?.status;
                if (status === 409) {
                  toast.error(t('oneShiftPerStaffDisableBlocked'));
                } else {
                  toast.error(t('saveFailed'));
                }
              } finally {
                oneShiftPerStaffSaveInFlightRef.current = false;
                setIsSavingOneShiftPerStaff(false);
              }
            }}
          />
        )}
      </div>

      {merges.length > 0 && (
        <div className="bg-card rounded-xl border border-border p-6">
          <h2 className="font-semibold text-foreground mb-3">{t('mergeHistory')}</h2>
          <div className="space-y-2 text-sm text-muted-foreground">
            {merges.map((entry) => (
              <p key={entry.id}>
                {entry.source_name} → {entry.target_name} · {entry.affected_payments} ·{' '}
                {formatDate(entry.merged_at)}
              </p>
            ))}
          </div>
        </div>
      )}
    </SettingsTabShell>
  );
}
