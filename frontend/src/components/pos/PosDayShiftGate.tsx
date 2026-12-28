'use client';

import { AlertTriangle, CheckCircle2, Loader2, Lock, LockOpen, RefreshCw } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { Button } from '@/components/ui/button';

interface PosDayShiftGateProps {
  loading: boolean;
  loadError: string | null;
  dayOpen: boolean;
  dayNumber: number | null;
  shiftOpen: boolean;
  canOpenDay: boolean;
  canOpenShift: boolean;
  onOpenDay: () => void;
  onOpenShift: () => void;
  onRefresh: () => void;
}

export function PosDayShiftGate({
  loading,
  loadError,
  dayOpen,
  dayNumber,
  shiftOpen,
  canOpenDay,
  canOpenShift,
  onOpenDay,
  onOpenShift,
  onRefresh,
}: PosDayShiftGateProps) {
  const t = useTranslations('dashboard');

  if (loading) {
    return (
      <div
        data-testid="pos-day-shift-gate-loading"
        className="flex flex-1 min-h-0 flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        <p className="text-sm text-muted-foreground">{t('posGateLoading')}</p>
      </div>
    );
  }

  return (
    <div
      data-testid="pos-day-shift-gate"
      className="flex flex-1 min-h-0 items-center justify-center overflow-y-auto bg-background p-4 sm:p-6"
    >
      <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-sm space-y-5">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-foreground">{t('posGateTitle')}</h1>
          <p className="text-sm text-muted-foreground">{t('posGateSubtitle')}</p>
        </div>

        {loadError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              <p className="font-medium">{t('posGateLoadError')}</p>
              <p className="text-xs opacity-90">{loadError}</p>
            </div>
          </div>
        )}

        <div className="space-y-3">
          {/* Step 1: Open Business Day */}
          <div
            data-testid="pos-gate-step-day"
            className={`rounded-xl border p-4 transition-colors ${
              dayOpen
                ? 'border-emerald-300 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/30'
                : 'border-amber-300 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-950/20'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  {dayOpen ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  )}
                  <span className="text-sm font-semibold text-foreground">
                    {t('posGateStep1Title')}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {dayOpen && dayNumber != null
                    ? t('businessDayOpenBadge', { number: dayNumber })
                    : t('posGateStep1Closed')}
                </p>
                {!dayOpen && !canOpenDay && !loadError && (
                  <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
                    {t('posGateStep1NoPermission')}
                  </p>
                )}
              </div>

              {!dayOpen && canOpenDay && (
                <Button
                  type="button"
                  size="sm"
                  data-testid="pos-gate-open-day-btn"
                  onClick={onOpenDay}
                  className="shrink-0 bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <LockOpen className="h-4 w-4" />
                  {t('openBusinessDay')}
                </Button>
              )}
            </div>
          </div>

          {/* Step 2: Open Shift */}
          <div
            data-testid="pos-gate-step-shift"
            className={`rounded-xl border p-4 transition-colors ${
              !dayOpen
                ? 'border-border bg-muted/40 opacity-60'
                : shiftOpen
                  ? 'border-emerald-300 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/30'
                  : 'border-amber-300 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-950/20'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  {shiftOpen ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Lock
                      className={`h-4 w-4 ${
                        dayOpen
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-muted-foreground'
                      }`}
                    />
                  )}
                  <span className="text-sm font-semibold text-foreground">
                    {t('posGateStep2Title')}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {!dayOpen
                    ? t('posGateStep2Locked')
                    : shiftOpen
                      ? t('posGateStep2Open')
                      : t('posGateStep2Closed')}
                </p>
                {dayOpen && !shiftOpen && !canOpenShift && !loadError && (
                  <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
                    {t('posGateStep2NoPermission')}
                  </p>
                )}
              </div>

              {dayOpen && !shiftOpen && canOpenShift && (
                <Button
                  type="button"
                  size="sm"
                  data-testid="pos-gate-open-shift-btn"
                  onClick={onOpenShift}
                  className="shrink-0 bg-brand text-white hover:bg-brand-hover"
                >
                  <LockOpen className="h-4 w-4" />
                  {t('openShift')}
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="flex justify-center pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="pos-gate-refresh-btn"
            onClick={onRefresh}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('posGateRefresh')}
          </Button>
        </div>
      </div>
    </div>
  );
}
