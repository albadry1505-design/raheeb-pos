'use client';

import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  ChefHat,
  ChevronDown,
  ClipboardList,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Hourglass,
  LayoutGrid,
  Lock,
  LockOpen,
  MessageCircle,
  Minus,
  ReceiptText,
  RotateCcw,
  Timer,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import { useTranslations, useLocale } from 'use-intl';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/auth';
import api from '@/lib/api';
import { CashCloseModal } from '@/components/dashboard/CashCloseModal';
import { BusinessDayModal } from '@/components/dashboard/BusinessDayModal';
import { ShiftOpenModal } from '@/components/dashboard/ShiftOpenModal';
import { ShiftCloseModal } from '@/components/dashboard/ShiftCloseModal';
import { SendWhatsAppReportModal } from '@/components/dashboard/SendWhatsAppReportModal';
import {
  DeliveryOrdersReportCard,
  type DeliverySummary,
} from '@/components/dashboard/DeliveryOrdersReportCard';
import { type PriceExceptionsReport } from '@/components/dashboard/PriceExceptionsCard';
import { DashboardOverviewTab } from '@/components/dashboard/DashboardOverviewTab';
import { DashboardOperationsTab } from '@/components/dashboard/DashboardOperationsTab';
import { DashboardSalesTab } from '@/components/dashboard/DashboardSalesTab';
import type {
  DailyStats,
  DashboardMetric,
  DashboardTabKey,
  DashboardTile,
  DaySummary,
  FinancialSummary,
  Insights,
  PeriodMode,
  RecentOrder,
  TopProduct,
  WeeklyComparison,
} from '@/components/dashboard/types';
import {
  useCashClose,
  type DayShiftDetail,
  type DayShiftsSummary,
} from '@/hooks/useCashClose';
import { useBusinessDay } from '@/hooks/useBusinessDay';
import { useCashSession } from '@/hooks/useCashSession';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useFormatDate } from '@/hooks/useFormatDate';
import { getCurrencyMinorUnitFactor } from '@/lib/countries';
import { splitHoursMinutes } from '@/lib/table-timing';
import { tenantCan } from '@/lib/permissions';
import { businessDateForInstant } from '@shared/business-date';
import { downloadBlob } from '@/lib/download';
import { exportReportAsPdf, MenuPopupBlockedError } from '@/lib/export-pdf';
import { shareDailySalesViaWhatsApp } from '@/lib/whatsapp-share';
import { Button } from '@/components/ui/button';
import { DatePickerInput } from '@/components/ui/date-picker-input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

function getMonthRange(month: string): { startDate: string; endDate: string } {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { startDate: `${month}-01`, endDate: `${month}-${String(lastDay).padStart(2, '0')}` };
}

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export default function DashboardPage() {
  const searchParams = useSearchParams();
  const { currentTenant } = useAuthStore();
  const t = useTranslations('dashboard');
  const tCommon = useTranslations('common');
  const tProducts = useTranslations('products');
  const tSettings = useTranslations('settings');
  const tWhatsAppConnection = useTranslations('whatsapp.connection');
  const tWhatsAppSend = useTranslations('whatsapp.send');
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<DashboardTabKey>('overview');
  const [stats, setStats] = useState<DailyStats | null>(null);
  const [daySummary, setDaySummary] = useState<DaySummary | null>(null);
  const [financialSummary, setFinancialSummary] = useState<FinancialSummary | null>(null);
  const [topProducts, setTopProducts] = useState<TopProduct[]>([]);
  const [recentOrders, setRecentOrders] = useState<RecentOrder[]>([]);
  const [insights, setInsights] = useState<Insights | null>(null);
  const [deliverySummary, setDeliverySummary] = useState<DeliverySummary | null>(null);
  const [deliveryModeFilter, setDeliveryModeFilter] = useState<'all' | 'private' | 'external'>(
    'all',
  );
  const [deliveryCompletedOnly, setDeliveryCompletedOnly] = useState(false);
  const [priceExceptionsReport, setPriceExceptionsReport] =
    useState<PriceExceptionsReport | null>(null);
  const [priceExceptionsSelection, setPriceExceptionsSelection] = useState({
    rangeKey: '',
    shiftId: '',
  });
  const [weeklyComparison, setWeeklyComparison] = useState<WeeklyComparison | null>(null);
  const [loading, setLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [dailySalesWhatsAppOpen, setDailySalesWhatsAppOpen] = useState(false);

  const isOwner = tenantCan(currentTenant, 'dashboard.view');
  const canViewFinancials = tenantCan(currentTenant, 'reports.financial.view');
  const canSendDailySalesWhatsApp =
    tenantCan(currentTenant, 'reports.view') &&
    tenantCan(currentTenant, 'reports.daily-sales.export') &&
    tenantCan(currentTenant, 'whatsapp.use');
  const canViewSettings = tenantCan(currentTenant, 'settings.view');
  const fmt = useFormatCurrency();
  // Financial figures require `reports.financial.view`, independently of `dashboard.view`;
  // mask them instead of showing a misleading zero when that permission isn't granted.
  const fmtFinancial = (value: number): string => (canViewFinancials ? fmt(value) : '—');
  const numFinancial = (value: number): string | number => (canViewFinancials ? value : '—');
  const { formatDateTime } = useFormatDate();
  const locale = useLocale();
  const timeZone = currentTenant?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  // Business day follows configured start time rather than midnight so pickers align with cash close.
  const todayLocal = businessDateForInstant({
    instant: new Date(),
    timezone: timeZone,
    startTime: currentTenant?.business_day_start_time || '00:00',
  });
  const [selectedDate, setSelectedDate] = useState(todayLocal);
  const [selectedMonth, setSelectedMonth] = useState(todayLocal.slice(0, 7));
  const [rangeStartDate, setRangeStartDate] = useState(() => shiftDate(todayLocal, -6));
  const [rangeEndDate, setRangeEndDate] = useState(todayLocal);
  const [periodMode, setPeriodMode] = useState<PeriodMode>('day');
  const isToday = periodMode === 'day' && selectedDate === todayLocal;
  const range =
    periodMode === 'month'
      ? getMonthRange(selectedMonth)
      : periodMode === 'range'
        ? { startDate: rangeStartDate, endDate: rangeEndDate }
        : { startDate: selectedDate, endDate: selectedDate };
  const priceExceptionsRangeKey = `${range.startDate}:${range.endDate}`;
  const priceExceptionsShiftId =
    priceExceptionsSelection.rangeKey === priceExceptionsRangeKey
      ? priceExceptionsSelection.shiftId
      : '';

  const handleRangeStartChange = (nextFrom: string) => {
    if (!nextFrom) return;
    setRangeStartDate(nextFrom);
    if (nextFrom > rangeEndDate) {
      setRangeEndDate(nextFrom);
    } else {
      const maxEnd = shiftDate(nextFrom, 92);
      if (rangeEndDate > maxEnd) {
        setRangeEndDate(maxEnd > todayLocal ? todayLocal : maxEnd);
      }
    }
  };

  const handleRangeEndChange = (nextTo: string) => {
    if (!nextTo) return;
    setRangeEndDate(nextTo);
    if (nextTo < rangeStartDate) {
      setRangeStartDate(nextTo);
    } else {
      const minStart = shiftDate(nextTo, -92);
      if (rangeStartDate < minStart) {
        setRangeStartDate(minStart);
      }
    }
  };

  useEffect(() => {
    if (currentTenant && !isOwner) {
      router.replace('/pos');
    }
  }, [currentTenant, isOwner, router]);

  // Reset loading state during render when core query parameters change.
  const syncKey = `${isOwner}:${periodMode}:${range.startDate}:${range.endDate}`;
  const [syncedKey, setSyncedKey] = useState(syncKey);
  if (syncKey !== syncedKey) {
    setSyncedKey(syncKey);
    if (isOwner) setLoading(true);
  }

  useEffect(() => {
    if (!isOwner) return;
    const controller = new AbortController();
    const dailyStatsRequest = isToday
      ? api.get('/reports/daily-stats', { signal: controller.signal })
      : Promise.resolve(null);
    const scopedSummary =
      periodMode !== 'day'
        ? Promise.resolve(null)
        : api.get('/reports/summary', {
            params: { date: selectedDate },
            signal: controller.signal,
          });
    const previousWeekDate = shiftDate(selectedDate, -7);
    const comparisonRequest =
      periodMode === 'day' && canViewFinancials
        ? api
            .get('/reports/financial-summary', {
              params: { start_date: previousWeekDate, end_date: previousWeekDate },
              signal: controller.signal,
            })
            .then((res) => ({
              sales: Number(res.data.financialSummary?.netCollected ?? 0),
              averageOrderValue: Number(res.data.financialSummary?.averageOrderValue ?? 0),
            }))
            .catch((err: unknown) => {
              if (
                err instanceof Error &&
                (err.name === 'CanceledError' || err.name === 'AbortError')
              )
                throw err;
              return null;
            })
        : Promise.resolve(null);
    // Skip financial-summary when `reports.financial.view` is absent so its 403 does not blank other tiles.
    const financialSummaryRequest = canViewFinancials
      ? api.get('/reports/financial-summary', {
          params: { start_date: range.startDate, end_date: range.endDate },
          signal: controller.signal,
        })
      : Promise.resolve(null);
    Promise.all([
      dailyStatsRequest,
      scopedSummary,
      financialSummaryRequest,
      api.get('/reports/topProducts', {
        params: { start_date: range.startDate, end_date: range.endDate, limit: 5 },
        signal: controller.signal,
      }),
      api.get('/reports/recentOrders', {
        params:
          periodMode !== 'day'
            ? { start_date: range.startDate, end_date: range.endDate, limit: 6 }
            : { date: selectedDate, limit: 6 },
        signal: controller.signal,
      }),
      api.get('/reports/insights', {
        params:
          periodMode !== 'day'
            ? { start_date: range.startDate, end_date: range.endDate }
            : { days: 30 },
        signal: controller.signal,
      }),
      comparisonRequest,
    ])
      .then(([statsRes, summaryRes, financialRes, topRes, recentRes, insightsRes, comparisonRes]) => {
        setStats(statsRes?.data ?? null);
        setDaySummary(summaryRes?.data?.summary ?? null);
        setFinancialSummary(financialRes?.data.financialSummary ?? null);
        setTopProducts(topRes.data.topProducts || []);
        setRecentOrders(recentRes.data.recentOrders || []);
        setInsights(insightsRes.data);
        setWeeklyComparison(comparisonRes);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && (err.name === 'CanceledError' || err.name === 'AbortError'))
          return;
        toast.error(tCommon('somethingWrong'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwner, canViewFinancials, periodMode, selectedDate, selectedMonth, rangeStartDate, rangeEndDate]);

  // Isolate delivery report fetches so toggling delivery filters does not refetch the whole dashboard.
  useEffect(() => {
    if (!isOwner) return;
    const controller = new AbortController();
    api
      .get('/reports/delivery-summary', {
        params: {
          ...(periodMode !== 'day'
            ? { start_date: range.startDate, end_date: range.endDate, limit: 100 }
            : { date: selectedDate, limit: 100 }),
          ...(deliveryModeFilter !== 'all' ? { delivery_mode: deliveryModeFilter } : {}),
          ...(deliveryCompletedOnly ? { completed_only: 'true' } : {}),
        },
        signal: controller.signal,
      })
      .then((res) => {
        setDeliverySummary(res.data?.deliverySummary ?? null);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && (err.name === 'CanceledError' || err.name === 'AbortError'))
          return;
        toast.error(tCommon('somethingWrong'));
      });
    return () => controller.abort();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isOwner,
    periodMode,
    selectedDate,
    range.startDate,
    range.endDate,
    deliveryModeFilter,
    deliveryCompletedOnly,
  ]);

  useEffect(() => {
    if (!isOwner) return;
    const controller = new AbortController();
    api
      .get('/reports/price-exceptions', {
        params: {
          start_date: range.startDate,
          end_date: range.endDate,
          shift_id: priceExceptionsShiftId || undefined,
        },
        signal: controller.signal,
      })
      .then((res) => {
        setPriceExceptionsReport(res.data.priceExceptions ?? null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setPriceExceptionsReport(null);
      });
    return () => controller.abort();
  }, [isOwner, range.startDate, range.endDate, priceExceptionsShiftId]);

  const cashClose = useCashClose();
  const { openCloseModal } = cashClose;
  const businessDay = useBusinessDay();
  const { openModal: openBusinessDayModal } = businessDay;
  const shiftSession = useCashSession();
  const { refresh: refreshShiftSession } = shiftSession;
  const canUseShift =
    tenantCan(currentTenant, 'cash.shifts.open') ||
    tenantCan(currentTenant, 'cash.shifts.close');
  const canCloseDay = tenantCan(currentTenant, 'cash.day-close');
  const minorFactor = getCurrencyMinorUnitFactor(currentTenant?.currency || '');
  const [dayShiftsState, setDayShiftsState] = useState<{
    businessDate: string;
    dayClosed: boolean;
    dayZNumber: number | null;
    shifts: DayShiftDetail[];
    summary: DayShiftsSummary | null;
  }>({
    businessDate: selectedDate,
    dayClosed: false,
    dayZNumber: null,
    shifts: [],
    summary: null,
  });
  const [printingShiftClosureId, setPrintingShiftClosureId] = useState<number | null>(null);
  const [daySummaryTick, setDaySummaryTick] = useState(0);

  const effectiveCloseDate = periodMode === 'day' ? selectedDate : cashClose.todayLocal;

  useEffect(() => {
    let cancelled = false;
    api
      .get('/cash-sessions/day-summary', { params: { date: effectiveCloseDate } })
      .then((res) => {
        if (cancelled) return;
        setDayShiftsState({
          businessDate: res.data?.business_date || effectiveCloseDate,
          dayClosed: Boolean(res.data?.day_closed),
          dayZNumber: res.data?.day_z_number ?? null,
          shifts: Array.isArray(res.data?.shifts) ? res.data.shifts : [],
          summary: res.data?.summary ?? null,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setDayShiftsState({
          businessDate: effectiveCloseDate,
          dayClosed: false,
          dayZNumber: null,
          shifts: [],
          summary: null,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveCloseDate, daySummaryTick]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleRefresh = () => {
      setDaySummaryTick((n) => n + 1);
      void refreshShiftSession();
    };
    window.addEventListener('flo-shift-changed', handleRefresh);
    window.addEventListener('flo-day-closed', handleRefresh);
    return () => {
      window.removeEventListener('flo-shift-changed', handleRefresh);
      window.removeEventListener('flo-day-closed', handleRefresh);
    };
  }, [refreshShiftSession]);

  const handleOpenOrCloseShiftFromDashboard = async () => {
    const result = await shiftSession.refresh();
    if (result.status !== 'ok') return;
    if (result.error) {
      toast.error(result.error || shiftSession.shiftLoadFailedMessage);
      return;
    }
    if (result.session || result.openSessions.length > 0) {
      shiftSession.setCloseModalOpen(true);
    } else {
      shiftSession.setOpenModalOpen(true);
    }
  };

  const handleCloseSpecificShift = async (sessionId: number) => {
    const result = await shiftSession.refresh();
    if (result.status !== 'ok') return;
    if (result.error) {
      toast.error(result.error || shiftSession.shiftLoadFailedMessage);
      return;
    }
    shiftSession.setSelectedSessionId(sessionId);
    shiftSession.setCloseModalOpen(true);
  };

  const handlePrintShiftClosure = async (closureId: number) => {
    setPrintingShiftClosureId(closureId);
    try {
      await shiftSession.printClosure(closureId, true);
    } finally {
      setPrintingShiftClosureId(null);
    }
  };

  const hasAnyOpenShift = Boolean(shiftSession.session) || shiftSession.openSessions.length > 0;
  const openShiftsCount =
    shiftSession.openSessions.length > 0
      ? shiftSession.openSessions.length
      : shiftSession.session
        ? 1
        : 0;
  const cashCloseAction = searchParams.get('action');
  const requestedCashCloseView = searchParams.get('view');
  const cashCloseView =
    requestedCashCloseView === 'x-report' || requestedCashCloseView === 'z-report'
      ? requestedCashCloseView
      : null;
  useEffect(() => {
    if (cashCloseAction === 'business-day') {
      void openBusinessDayModal();
      router.replace('/dashboard', { scroll: false });
      return;
    }
    if (cashCloseAction !== 'cash-close') return;
    openCloseModal(cashCloseView);
    router.replace('/dashboard', { scroll: false });
  }, [cashCloseAction, cashCloseView, openBusinessDayModal, openCloseModal, router]);

  const exportDailySales = async (format: 'xlsx' | 'csv' | 'pdf', businessDate?: string) => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const dateParams = businessDate
        ? { date: businessDate }
        : periodMode === 'day'
          ? { date: selectedDate }
          : { from: range.startDate, to: range.endDate };
      const span =
        businessDate ??
        (periodMode === 'day' || range.startDate === range.endDate
          ? range.startDate
          : `${range.startDate}_to_${range.endDate}`);

      if (format === 'pdf') {
        await exportReportAsPdf({
          endpoint: '/reports/daily-sales/export',
          params: dateParams,
          filename: `daily-sales-${span}.pdf`,
        });
        return;
      }

      if (format === 'xlsx') {
        const res = await api.get('/reports/daily-sales/export', {
          params: { ...dateParams, format: 'xlsx' },
          responseType: 'blob',
        });
        downloadBlob(res.data as Blob, `daily-sales-${span}.xlsx`);
        return;
      }
      toast(t('exportCsvStarted'));
      for (const part of ['summary', 'daily', 'taxes', 'items', 'payments'] as const) {
        const res = await api.get('/reports/daily-sales/export', {
          params: { ...dateParams, format: 'csv', part },
          responseType: 'blob',
        });
        downloadBlob(res.data as Blob, `daily-sales-${span}-${part}.csv`);
      }
    } catch (error) {
      toast.error(
        error instanceof MenuPopupBlockedError
          ? tProducts('menuPopupBlocked')
          : tCommon('downloadFailed'),
      );
    } finally {
      setIsExporting(false);
    }
  };

  const exportDailyInvoices = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const dateParams =
        periodMode === 'day'
          ? { date: selectedDate }
          : { from: range.startDate, to: range.endDate };
      const span =
        periodMode === 'day' || range.startDate === range.endDate
          ? range.startDate
          : `${range.startDate}_to_${range.endDate}`;

      await exportReportAsPdf({
        endpoint: '/reports/daily-invoices/export',
        params: dateParams,
        filename: `invoices-${span}.pdf`,
        pageSize: 'A4',
      });
    } catch (error) {
      toast.error(
        error instanceof MenuPopupBlockedError
          ? tProducts('menuPopupBlocked')
          : tCommon('downloadFailed'),
      );
    } finally {
      setIsExporting(false);
    }
  };

  const exportCustomerSales = async (format: 'xlsx' | 'csv') => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const res = await api.get('/reports/customer-sales/export', {
        params: { start_date: range.startDate, end_date: range.endDate, format },
        responseType: 'blob',
      });
      const span =
        range.startDate === range.endDate
          ? range.startDate
          : `${range.startDate}_to_${range.endDate}`;
      downloadBlob(res.data as Blob, `customer-sales-${span}.${format}`);
    } catch {
      toast.error(tCommon('downloadFailed'));
    } finally {
      setIsExporting(false);
    }
  };

  const handleSendDailySalesWhatsApp = async (phoneE164: string): Promise<boolean> => {
    try {
      const dateParams =
        periodMode === 'day'
          ? { date: selectedDate }
          : { from: range.startDate, to: range.endDate };
      const result = await shareDailySalesViaWhatsApp(dateParams, phoneE164);
      if (result === false) {
        toast.error(tCommon('somethingWrong'));
        return false;
      }
      toast.success(
        t(
          result === 'sent'
            ? 'reportSentSuccess'
            : result === 'submitted'
              ? 'reportSubmittedPending'
              : 'reportOpeningWhatsAppWeb',
        ),
      );
      return true;
    } catch (err: unknown) {
      const reason = (err as { response?: { data?: { reason?: string } } })?.response?.data?.reason;
      if (reason === 'offline_mode') {
        toast.error(tSettings('offlineModeTitle'));
      } else if (reason === 'feature_off') {
        toast.error(tWhatsAppConnection('notEnabled'));
      } else if (reason === 'blocked') {
        toast.error(tWhatsAppSend('error.blocked'));
      } else if (reason === 'not_on_whatsapp') {
        toast.error(tWhatsAppSend('error.notOnWhatsapp'));
      } else if (reason === 'rate_limited' || reason === 'cooldown') {
        toast.error(tWhatsAppSend('error.rateLimited'));
      } else {
        toast.error(tCommon('somethingWrong'));
      }
      return false;
    }
  };

  if (!isOwner) return null;

  const paymentMethods = financialSummary?.paymentMethods ?? [];
  const paymentMethodsTotal = paymentMethods.reduce((sum, pm) => sum + Number(pm.total), 0);

  const getComparisonBadge = (current: number, previous: number) => {
    const difference = current - previous;
    const direction = difference === 0 ? 'flat' : difference > 0 ? 'up' : 'down';
    const percent =
      previous === 0 ? null : Math.round((Math.abs(difference) / Math.abs(previous)) * 100);
    const Icon = direction === 'up' ? ArrowUpRight : direction === 'down' ? ArrowDownRight : Minus;
    const label =
      difference === 0
        ? t('kpiNoChangeVsSameDayLastWeek')
        : previous === 0
          ? t('kpiNewVsSameDayLastWeek')
          : t('kpiChangeVsSameDayLastWeek', {
              percent: `${direction === 'down' ? '-' : direction === 'up' ? '+' : ''}${percent}`,
            });
    const tone =
      direction === 'up'
        ? 'bg-emerald-100/80 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
        : direction === 'down'
          ? 'bg-red-100/80 text-red-700 dark:bg-red-950/50 dark:text-red-300'
          : 'bg-muted text-muted-foreground';
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}
      >
        <Icon size={12} />
        {label}
      </span>
    );
  };

  const salesComparison = weeklyComparison
    ? getComparisonBadge(financialSummary?.netCollected ?? 0, weeklyComparison.sales)
    : null;
  const aovComparison = weeklyComparison
    ? getComparisonBadge(
        financialSummary?.averageOrderValue ?? 0,
        weeklyComparison.averageOrderValue,
      )
    : null;

  const primaryTiles: DashboardTile[] =
    periodMode !== 'day'
      ? [
          {
            label: t('netCollections'),
            value: fmtFinancial(financialSummary?.netCollected ?? 0),
            icon: Banknote,
            color:
              'border-emerald-200 bg-emerald-50/80 dark:border-emerald-800/50 dark:bg-emerald-950/30',
            iconBg: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300',
            href: '/orders',
          },
          {
            label: t('grossCollections'),
            value: fmtFinancial(financialSummary?.grossCollected ?? 0),
            icon: TrendingUp,
            color: 'border-blue-200 bg-blue-50/80 dark:border-blue-800/50 dark:bg-blue-950/30',
            iconBg: 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300',
            href: '/orders',
          },
          {
            label: t('billsCollected'),
            value: numFinancial(financialSummary?.billCount ?? 0),
            icon: ReceiptText,
            color:
              'border-violet-200 bg-violet-50/80 dark:border-violet-800/50 dark:bg-violet-950/30',
            iconBg: 'bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-300',
            href: '/orders',
          },
          {
            label: t('refunds'),
            value: fmtFinancial(financialSummary?.refunded ?? 0),
            icon: RotateCcw,
            color: 'border-red-200 bg-red-50/80 dark:border-red-800/50 dark:bg-red-950/30',
            iconBg: 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300',
            href: '/orders',
          },
        ]
      : isToday
        ? [
            {
              label: t('todaySales'),
              value: fmtFinancial(financialSummary?.netCollected ?? 0),
              comparison: salesComparison,
              icon: Banknote,
              color:
                'border-emerald-200 bg-emerald-50/80 dark:border-emerald-800/50 dark:bg-emerald-950/30',
              iconBg:
                'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300',
              href: '/orders',
            },
            {
              label: t('runningOrders'),
              value: stats?.runningOrders ?? 0,
              meta: t('liveNow'),
              icon: ChefHat,
              color: 'border-blue-200 bg-blue-50/80 dark:border-blue-800/50 dark:bg-blue-950/30',
              iconBg: 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300',
              href: '/orders',
            },
            {
              label: t('pendingOrders'),
              value: stats?.pendingOrders ?? 0,
              meta: t('liveNow'),
              icon: Clock,
              color:
                'border-amber-200 bg-amber-50/80 dark:border-amber-800/50 dark:bg-amber-950/30',
              iconBg: 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300',
              href: '/orders',
            },
            {
              label: t('tablesOccupied'),
              value: stats?.tablesOccupied ?? 0,
              meta: t('liveNow'),
              icon: LayoutGrid,
              color:
                'border-violet-200 bg-violet-50/80 dark:border-violet-800/50 dark:bg-violet-950/30',
              iconBg: 'bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-300',
              href: '/tables',
            },
          ]
        : [
            {
              label: t('sales'),
              value: fmtFinancial(financialSummary?.netCollected ?? 0),
              comparison: salesComparison,
              icon: Banknote,
              color:
                'border-emerald-200 bg-emerald-50/80 dark:border-emerald-800/50 dark:bg-emerald-950/30',
              iconBg:
                'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300',
              href: '/orders',
            },
            {
              label: t('orders'),
              value: daySummary?.orders.count ?? 0,
              icon: ClipboardList,
              color: 'border-blue-200 bg-blue-50/80 dark:border-blue-800/50 dark:bg-blue-950/30',
              iconBg: 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300',
              href: '/orders',
            },
            {
              label: t('newCustomers'),
              value: daySummary?.customers.new ?? 0,
              icon: Trophy,
              color:
                'border-amber-200 bg-amber-50/80 dark:border-amber-800/50 dark:bg-amber-950/30',
              iconBg: 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300',
              href: '/customers',
            },
            {
              label: t('billsCollected'),
              value: numFinancial(financialSummary?.billCount ?? 0),
              icon: ReceiptText,
              color:
                'border-violet-200 bg-violet-50/80 dark:border-violet-800/50 dark:bg-violet-950/30',
              iconBg: 'bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-300',
              href: '/orders',
            },
          ];

  const secondaryMetrics: DashboardMetric[] =
    periodMode === 'day' && isToday
      ? [
          {
            label: t('avgTableTurn'),
            value:
              stats?.avgTableTurnMinutes != null
                ? (() => {
                    const { h, m } = splitHoursMinutes(stats.avgTableTurnMinutes);
                    return h > 0
                      ? tCommon('timeHoursMinutes', { h, m })
                      : tCommon('timeMinutes', { m });
                  })()
                : '—',
            icon: Hourglass,
            iconBg: 'bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300',
          },
          {
            label: t('aov'),
            value: fmtFinancial(financialSummary?.averageOrderValue ?? 0),
            comparison: aovComparison,
            icon: TrendingUp,
            iconBg: 'bg-teal-100 text-teal-700 dark:bg-teal-900/50 dark:text-teal-300',
          },
          {
            label: t('avgPrepTime'),
            value:
              insights?.avgPrepTimeMinutes != null
                ? t('minutesValue', { minutes: insights.avgPrepTimeMinutes })
                : '—',
            icon: Timer,
            iconBg: 'bg-orange-100 text-orange-700 dark:bg-orange-900/50 dark:text-orange-300',
          },
        ]
      : [];

  const activeDayForSelectedDate = isToday ? businessDay.currentDay : null;
  const selectedDayShifts = activeDayForSelectedDate
    ? activeDayForSelectedDate.dayShifts
    : dayShiftsState.shifts;
  const selectedDayShiftsSummary = activeDayForSelectedDate
    ? activeDayForSelectedDate.dayShiftsSummary
    : dayShiftsState.summary;

  const priceExceptionsCount = priceExceptionsReport?.count ?? 0;
  const priceExceptionsTotal = priceExceptionsReport?.totalDifference ?? 0;
  const operationsBadgeCount =
    (selectedDayShiftsSummary?.open_shifts ?? 0) + (priceExceptionsCount > 0 ? 1 : 0);
  const deliveryBadgeCount =
    (deliverySummary?.totals.unpaidCount ?? 0) > 0 ||
    (deliverySummary?.unassignedCourierCount ?? 0) > 0
      ? deliverySummary?.totals.unpaidCount || deliverySummary?.unassignedCourierCount || 0
      : 0;

  return (
    <div className="min-h-full bg-background p-4 sm:p-6 lg:p-7">
      {/* Row 1: Title, live operational status pill, and shift/day controls */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            {t('title')}
          </h1>
          {businessDay.currentDay && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <span className="size-1.5 rounded-full bg-emerald-500" />
              {t('dayOpenStatusPill', { number: businessDay.currentDay.day_number })}
              {openShiftsCount > 0 && (
                <>
                  <span>·</span>
                  <span>{t('openShiftsCountPill', { count: openShiftsCount })}</span>
                </>
              )}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canUseShift && (
            <Button
              type="button"
              variant="outline"
              disabled={shiftSession.loading}
              onClick={() => void handleOpenOrCloseShiftFromDashboard()}
              data-testid="dashboard-shift-action-btn"
              className={`h-9 rounded-xl px-3.5 shadow-sm ${
                hasAnyOpenShift
                  ? 'border-emerald-500/60 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-950/70'
                  : 'bg-card text-foreground'
              }`}
            >
              {hasAnyOpenShift ? <Lock size={14} /> : <LockOpen size={14} />}
              {hasAnyOpenShift
                ? shiftSession.openSessions.length > 1
                  ? `${t('closeShiftSession')} (${shiftSession.openSessions.length})`
                  : t('closeShiftSession')
                : t('openShift')}
            </Button>
          )}
          <Button
            type="button"
            onClick={() => void businessDay.openModal()}
            disabled={businessDay.loading || Boolean(businessDay.error)}
            title={businessDay.error ?? undefined}
            data-testid="dashboard-day-close-btn"
            className={`h-9 rounded-xl px-3.5 shadow-sm ${
              businessDay.error
                ? 'border border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15'
                : businessDay.currentDay
                  ? 'bg-brand text-white hover:bg-brand-hover'
                  : 'border border-emerald-600/40 bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
          >
            {businessDay.currentDay ? <Lock size={14} /> : <LockOpen size={14} />}
            {businessDay.error
              ? businessDay.error
              : businessDay.currentDay
                ? t('closeBusinessDayAction', { number: businessDay.currentDay.day_number })
                : t('openBusinessDay')}
          </Button>
        </div>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as DashboardTabKey)}
        className="gap-4"
      >
        {/* Row 2: Section tabs + period selector + date picker + export dropdown */}
        <div className="flex flex-col gap-3 border-b border-border pb-3 xl:flex-row xl:items-center xl:justify-between">
          <TabsList
            aria-label={t('dashboardSections')}
            className="h-auto w-full justify-start gap-1 overflow-x-auto rounded-xl bg-muted/60 p-1 sm:w-fit"
          >
            <TabsTrigger
              value="overview"
              data-testid="dashboard-tab-overview"
              className="flex-none rounded-lg px-3.5 py-2 text-xs font-semibold sm:text-sm"
            >
              {t('tabOverview')}
            </TabsTrigger>
            <TabsTrigger
              value="operations"
              data-testid="dashboard-tab-operations"
              className="flex-none rounded-lg px-3.5 py-2 text-xs font-semibold sm:text-sm"
            >
              {t('tabOperations')}
              {operationsBadgeCount > 0 && (
                <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[11px] leading-none text-amber-700 dark:text-amber-300 tabular-nums">
                  {operationsBadgeCount}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="sales"
              data-testid="dashboard-tab-sales"
              className="flex-none rounded-lg px-3.5 py-2 text-xs font-semibold sm:text-sm"
            >
              {t('tabSales')}
            </TabsTrigger>
            <TabsTrigger
              value="delivery"
              data-testid="dashboard-tab-delivery"
              className="flex-none rounded-lg px-3.5 py-2 text-xs font-semibold sm:text-sm"
            >
              {t('tabDelivery')}
              {deliveryBadgeCount > 0 && (
                <span className="rounded-full bg-red-500/20 px-1.5 py-0.5 text-[11px] leading-none text-red-700 dark:text-red-300 tabular-nums">
                  {deliveryBadgeCount}
                </span>
              )}
            </TabsTrigger>
          </TabsList>

          <div className="flex flex-wrap items-center gap-2">
            {periodMode === 'day' ? (
              <DatePickerInput
                type="date"
                value={selectedDate}
                max={todayLocal}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="h-9 rounded-xl border border-border bg-card ps-3 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
                buttonClassName="rounded-e-xl"
                aria-label={t('selectDate')}
                pickerAriaLabel={t('openDatePicker')}
              />
            ) : periodMode === 'month' ? (
              <DatePickerInput
                type="month"
                value={selectedMonth}
                max={todayLocal.slice(0, 7)}
                onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
                className="h-9 rounded-xl border border-border bg-card ps-3 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
                buttonClassName="rounded-e-xl"
                aria-label={t('selectMonth')}
                pickerAriaLabel={t('openMonthPicker')}
              />
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <DatePickerInput
                  type="date"
                  value={rangeStartDate}
                  max={todayLocal}
                  onChange={(e) => handleRangeStartChange(e.target.value)}
                  className="h-9 rounded-xl border border-border bg-card ps-3 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
                  buttonClassName="rounded-e-xl"
                  aria-label={t('periodStart')}
                  pickerAriaLabel={t('openDatePicker')}
                />
                <DatePickerInput
                  type="date"
                  value={rangeEndDate}
                  min={rangeStartDate}
                  max={
                    shiftDate(rangeStartDate, 92) < todayLocal
                      ? shiftDate(rangeStartDate, 92)
                      : todayLocal
                  }
                  onChange={(e) => handleRangeEndChange(e.target.value)}
                  className="h-9 rounded-xl border border-border bg-card ps-3 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
                  buttonClassName="rounded-e-xl"
                  aria-label={t('periodEnd')}
                  pickerAriaLabel={t('openDatePicker')}
                />
              </div>
            )}

            <div
              className="flex h-9 rounded-xl border border-border bg-card p-1 shadow-sm"
              role="group"
              aria-label={t('periodView')}
            >
              {(['day', 'month', 'range'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPeriodMode(mode)}
                  className={`min-w-14 rounded-lg px-2.5 text-xs font-medium transition-colors sm:text-sm ${periodMode === mode ? 'bg-foreground text-background shadow-sm' : 'text-muted-foreground hover:bg-muted'}`}
                  aria-pressed={periodMode === mode}
                >
                  {t(mode)}
                </button>
              ))}
            </div>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isExporting}
                  className="h-9 rounded-xl bg-card px-3.5 shadow-sm"
                  title={t('exportSales')}
                >
                  <Download size={14} />
                  {t('exportSales')}
                  <ChevronDown size={14} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onSelect={() => exportDailySales('xlsx')}>
                  <FileSpreadsheet size={14} />
                  {t('exportXlsx')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportDailySales('csv')}>
                  <FileText size={14} />
                  {t('exportCsv')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportDailySales('pdf')}>
                  <FileText size={14} />
                  {t('exportPdf')}
                </DropdownMenuItem>
                {canSendDailySalesWhatsApp && (
                  <DropdownMenuItem onSelect={() => setDailySalesWhatsAppOpen(true)}>
                    <MessageCircle size={14} className="text-emerald-500" />
                    {t('sendViaWhatsApp')}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => exportDailyInvoices()}>
                  <FileText size={14} />
                  {t('exportInvoicesPdf')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{t('exportCustomerSales')}</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => exportCustomerSales('xlsx')}>
                  <FileSpreadsheet size={14} />
                  {t('exportXlsx')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportCustomerSales('csv')}>
                  <FileText size={14} />
                  {t('exportCsv')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {loading ? (
          <div
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
            role="status"
            aria-live="polite"
          >
            <span className="sr-only">{tCommon('loading')}</span>
            {[0, 1, 2, 3].map((item) => (
              <div
                key={item}
                aria-hidden="true"
                className="h-32 animate-pulse rounded-2xl border border-border bg-card/70"
              />
            ))}
          </div>
        ) : (
          <>
            <TabsContent value="overview" className="mt-0">
              <DashboardOverviewTab
                primaryTiles={primaryTiles}
                secondaryMetrics={secondaryMetrics}
                canViewFinancials={canViewFinancials}
                financialSummary={financialSummary}
                recentOrders={recentOrders}
                topProducts={topProducts}
                paymentMethods={paymentMethods}
                paymentMethodsTotal={paymentMethodsTotal}
                deliverySummary={deliverySummary}
                priceExceptionsCount={priceExceptionsCount}
                priceExceptionsTotal={priceExceptionsTotal}
                periodMode={periodMode}
                isToday={isToday}
                selectedDate={selectedDate}
                fmt={fmt}
                fmtFinancial={fmtFinancial}
                onSelectTab={setActiveTab}
              />
            </TabsContent>

            <TabsContent value="operations" className="mt-0">
              <DashboardOperationsTab
                periodMode={periodMode}
                rangeStartDate={range.startDate}
                rangeEndDate={range.endDate}
                locale={locale}
                insights={insights}
                activeDayNumber={activeDayForSelectedDate?.day_number ?? null}
                activeDayOpenedBy={activeDayForSelectedDate?.opened_by_name ?? null}
                hasCurrentOpenDay={Boolean(businessDay.currentDay)}
                dayClosed={dayShiftsState.dayClosed}
                dayZNumber={dayShiftsState.dayZNumber}
                selectedDayShifts={selectedDayShifts}
                selectedDayShiftsSummary={selectedDayShiftsSummary}
                minorFactor={minorFactor}
                fmt={fmt}
                canCloseDay={canCloseDay}
                canUseShift={canUseShift}
                printingShiftClosureId={printingShiftClosureId}
                onOpenBusinessDayModal={(mode) => void businessDay.openModal(mode)}
                onCloseSpecificShift={(sessionId) => void handleCloseSpecificShift(sessionId)}
                onPrintShiftClosure={(closureId) => void handlePrintShiftClosure(closureId)}
                priceExceptionsReport={priceExceptionsReport}
                priceExceptionsShiftId={priceExceptionsShiftId}
                onPriceExceptionsShiftIdChange={(nextShiftId) =>
                  setPriceExceptionsSelection({
                    rangeKey: priceExceptionsRangeKey,
                    shiftId: nextShiftId,
                  })
                }
              />
            </TabsContent>

            <TabsContent value="sales" className="mt-0">
              <DashboardSalesTab
                canViewFinancials={canViewFinancials}
                financialSummary={financialSummary}
                topProducts={topProducts}
                insights={insights}
                periodMode={periodMode}
                isToday={isToday}
                fmt={fmt}
                formatDateTime={formatDateTime}
              />
            </TabsContent>

            <TabsContent value="delivery" className="mt-0">
              <DeliveryOrdersReportCard
                summary={deliverySummary}
                fmtFinancial={fmtFinancial}
                formatDateTime={formatDateTime}
                periodMode={periodMode}
                selectedDate={selectedDate}
                modeFilter={deliveryModeFilter}
                onModeFilterChange={setDeliveryModeFilter}
                completedOnly={deliveryCompletedOnly}
                onCompletedOnlyChange={setDeliveryCompletedOnly}
              />
            </TabsContent>
          </>
        )}
      </Tabs>

      {/* Modals stay mounted at page root regardless of active tab so deep links and actions always work */}
      <CashCloseModal
        model={cashClose}
        onCloseBlockingShift={
          canUseShift ? (sessionId) => void handleCloseSpecificShift(sessionId) : undefined
        }
        dailySalesExport={
          tenantCan(currentTenant, 'reports.daily-sales.export')
            ? { busy: isExporting, exportPdf: (date) => void exportDailySales('pdf', date) }
            : undefined
        }
      />
      <BusinessDayModal
        model={businessDay}
        onCloseBlockingShift={
          canUseShift ? (sessionId) => void handleCloseSpecificShift(sessionId) : undefined
        }
      />
      <ShiftOpenModal model={shiftSession} />
      <ShiftCloseModal model={shiftSession} />
      <SendWhatsAppReportModal
        open={dailySalesWhatsAppOpen}
        country={currentTenant?.country ?? ''}
        canViewSettings={canViewSettings}
        onOpenChange={setDailySalesWhatsAppOpen}
        onSend={handleSendDailySalesWhatsApp}
      />
    </div>
  );
}
