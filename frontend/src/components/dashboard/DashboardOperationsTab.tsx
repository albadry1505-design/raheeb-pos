'use client';

import { BarChart3, CheckCircle2, Lock, LockOpen } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { Button } from '@/components/ui/button';
import { DayShiftsBreakdown } from '@/components/dashboard/DayShiftsBreakdown';
import {
  PriceExceptionsCard,
  type PriceExceptionsReport,
} from '@/components/dashboard/PriceExceptionsCard';
import type { DayShiftDetail, DayShiftsSummary } from '@/hooks/useCashClose';
import type { Insights, PeriodMode } from '@/components/dashboard/types';

function formatHourLabel(hour: number, locale: string): string {
  const reference = new Date(Date.UTC(2000, 0, 1, hour));
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', timeZone: 'UTC' }).format(reference);
}

function formatWeekdayLabel(dayIndex: number, locale: string): string {
  const reference = new Date(2000, 0, 2 + dayIndex);
  return new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(reference);
}

interface DashboardOperationsTabProps {
  periodMode: PeriodMode;
  rangeStartDate: string;
  rangeEndDate: string;
  locale: string;
  insights: Insights | null;
  activeDayNumber: number | null;
  activeDayOpenedBy: string | null;
  hasCurrentOpenDay: boolean;
  dayClosed: boolean;
  dayZNumber: number | null;
  selectedDayShifts: DayShiftDetail[];
  selectedDayShiftsSummary: DayShiftsSummary | null;
  minorFactor: number;
  fmt: (value: number) => string;
  canCloseDay: boolean;
  canUseShift: boolean;
  printingShiftClosureId: number | null;
  onOpenBusinessDayModal: (mode: 'open' | 'close') => void;
  onCloseSpecificShift: (sessionId: number) => void;
  onPrintShiftClosure: (closureId: number) => void;
  priceExceptionsReport: PriceExceptionsReport | null;
  priceExceptionsShiftId: string;
  onPriceExceptionsShiftIdChange: (nextShiftId: string) => void;
}

export function DashboardOperationsTab({
  periodMode,
  rangeStartDate,
  rangeEndDate,
  locale,
  insights,
  activeDayNumber,
  activeDayOpenedBy,
  hasCurrentOpenDay,
  dayClosed,
  dayZNumber,
  selectedDayShifts,
  selectedDayShiftsSummary,
  minorFactor,
  fmt,
  canCloseDay,
  canUseShift,
  printingShiftClosureId,
  onOpenBusinessDayModal,
  onCloseSpecificShift,
  onPrintShiftClosure,
  priceExceptionsReport,
  priceExceptionsShiftId,
  onPriceExceptionsShiftIdChange,
}: DashboardOperationsTabProps) {
  const t = useTranslations('dashboard');

  return (
    <div className="space-y-4">
      {periodMode === 'day' &&
        (activeDayNumber !== null || selectedDayShifts.length > 0 || dayClosed) && (
          <div className="space-y-2.5">
            {activeDayNumber !== null ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand/30 bg-brand/5 px-4 py-2.5 text-sm text-foreground">
                <div className="flex items-center gap-2 font-medium">
                  <LockOpen size={16} className="text-brand" />
                  <span>{t('businessDayOpenBadge', { number: activeDayNumber })}</span>
                  {activeDayOpenedBy && (
                    <span className="text-xs text-muted-foreground">({activeDayOpenedBy})</span>
                  )}
                </div>
                {canCloseDay && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    onClick={() => onOpenBusinessDayModal('close')}
                  >
                    <Lock size={13} />
                    {t('closeBusinessDayAction', { number: activeDayNumber })}
                  </Button>
                )}
              </div>
            ) : (
              dayClosed && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                  <div className="flex items-center gap-2 font-medium">
                    <CheckCircle2
                      size={16}
                      className="text-emerald-600 dark:text-emerald-400"
                    />
                    <span>
                      {t('dayClosedSuccessBanner', {
                        zNumber: dayZNumber ?? '',
                      })}
                    </span>
                  </div>
                  {canCloseDay && !hasCurrentOpenDay && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 border-emerald-400 bg-white/80 dark:bg-emerald-950/60"
                      onClick={() => onOpenBusinessDayModal('open')}
                    >
                      <LockOpen size={13} />
                      {t('openBusinessDay')}
                    </Button>
                  )}
                </div>
              )
            )}

            {selectedDayShifts.length > 0 && (
              <DayShiftsBreakdown
                shifts={selectedDayShifts}
                summary={selectedDayShiftsSummary}
                minorFactor={minorFactor}
                fmt={fmt}
                onCloseOpenShift={canUseShift ? onCloseSpecificShift : undefined}
                onPrintShiftClosure={onPrintShiftClosure}
                printingShiftClosureId={printingShiftClosureId}
                labels={{
                  title: t('dayShiftsTitle', {
                    count: selectedDayShifts.length,
                  }),
                  subtitle: t('dayShiftsSubtitle'),
                  empty: t('dayShiftsEmpty'),
                  aggregatedTotal: t('dayShiftsAggregatedTotal', {
                    count: selectedDayShifts.length,
                  }),
                  shiftNumber: (num) => t('shiftNumberLabel', { number: num }),
                  statusOpen: t('shiftStatusOpen'),
                  statusClosed: t('shiftStatusClosed'),
                  openedBy: (name) => t('shiftOpenedBy', { name }),
                  closedBy: (name) => t('shiftClosedBy', { name }),
                  sales: t('shiftDetailsSales'),
                  net: t('shiftDetailsNet'),
                  bills: t('shiftDetailsBills'),
                  refunds: t('shiftDetailsRefunds'),
                  openingFloat: t('shiftDetailsFloat'),
                  expectedCash: t('shiftDetailsExpected'),
                  countedCash: t('shiftDetailsCounted'),
                  variance: t('shiftDetailsVariance'),
                  payments: t('ticketSectionPayments'),
                  payIn: t('payIn'),
                  payOut: t('payOut'),
                  safeDrop: t('safeDrop'),
                  closeShiftNow: t('closeOpenShiftNow'),
                  printZ: t('reprintZ'),
                }}
              />
            )}
          </div>
        )}

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="border-b border-border px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-xl bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-900/50 dark:text-fuchsia-300">
              <BarChart3 size={16} />
            </span>
            <div>
              <h2 className="font-semibold text-foreground">{t('businessPatterns')}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t('businessPatternsHint', { days: insights?.windowDays ?? 30 })}
              </p>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-px bg-border lg:grid-cols-4">
          <div className="bg-card p-4">
            <p className="text-xs text-muted-foreground">{t('busiestHour')}</p>
            <p className="mt-2 text-lg font-bold text-foreground">
              {insights?.busiestHour
                ? formatHourLabel(insights.busiestHour.hour, locale)
                : t('notEnoughData')}
            </p>
            {insights?.busiestHour && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('ordersCount', { count: insights.busiestHour.orderCount })}
              </p>
            )}
          </div>
          <div className="bg-card p-4">
            <p className="text-xs text-muted-foreground">{t('idlestHour')}</p>
            <p className="mt-2 text-lg font-bold text-foreground">
              {insights?.idlestHour
                ? formatHourLabel(insights.idlestHour.hour, locale)
                : t('notEnoughData')}
            </p>
            {insights?.idlestHour && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('ordersCount', { count: insights.idlestHour.orderCount })}
              </p>
            )}
          </div>
          <div className="bg-card p-4">
            <p className="text-xs text-muted-foreground">{t('busiestDay')}</p>
            <p className="mt-2 text-lg font-bold text-foreground">
              {insights?.busiestDayOfWeek
                ? formatWeekdayLabel(insights.busiestDayOfWeek.dayIndex, locale)
                : t('notEnoughData')}
            </p>
            {insights?.busiestDayOfWeek && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('ordersCount', { count: insights.busiestDayOfWeek.orderCount })}
              </p>
            )}
          </div>
          <div className="bg-card p-4">
            <p className="text-xs text-muted-foreground">{t('idlestDay')}</p>
            <p className="mt-2 text-lg font-bold text-foreground">
              {insights?.idlestDayOfWeek
                ? formatWeekdayLabel(insights.idlestDayOfWeek.dayIndex, locale)
                : t('notEnoughData')}
            </p>
            {insights?.idlestDayOfWeek && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('ordersCount', { count: insights.idlestDayOfWeek.orderCount })}
              </p>
            )}
          </div>
        </div>
      </div>

      <PriceExceptionsCard
        startDate={rangeStartDate}
        endDate={rangeEndDate}
        report={priceExceptionsReport}
        shiftId={priceExceptionsShiftId}
        onShiftIdChange={onPriceExceptionsShiftIdChange}
      />
    </div>
  );
}
