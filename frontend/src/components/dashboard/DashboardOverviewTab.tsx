'use client';

import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  ClipboardList,
  TrendingUp,
  Truck,
  Wallet,
} from 'lucide-react';
import { useTranslations } from 'use-intl';
import { Ltr } from '@/components/layout/Ltr';
import { PAYMENT_METHODS } from '@/lib/payment-methods';
import { ORDER_STATUS_LABEL_KEYS } from '@/lib/i18n-enums';
import type { DeliverySummary } from '@/components/dashboard/DeliveryOrdersReportCard';
import {
  BUILT_IN_PAYMENT_KEYS,
  ORDER_STATUS_COLOR,
  type DashboardMetric,
  type DashboardTabKey,
  type DashboardTile,
  type FinancialSummary,
  type OrdersKey,
  type PaymentMethodBreakdown,
  type PeriodMode,
  type RecentOrder,
  type TopProduct,
} from '@/components/dashboard/types';

interface DashboardOverviewTabProps {
  primaryTiles: DashboardTile[];
  secondaryMetrics: DashboardMetric[];
  canViewFinancials: boolean;
  financialSummary: FinancialSummary | null;
  recentOrders: RecentOrder[];
  topProducts: TopProduct[];
  paymentMethods: PaymentMethodBreakdown[];
  paymentMethodsTotal: number;
  deliverySummary: DeliverySummary | null;
  priceExceptionsCount: number;
  priceExceptionsTotal: number;
  periodMode: PeriodMode;
  isToday: boolean;
  selectedDate: string;
  fmt: (value: number) => string;
  fmtFinancial: (value: number) => string;
  onSelectTab: (tab: DashboardTabKey) => void;
}

export function DashboardOverviewTab({
  primaryTiles,
  secondaryMetrics,
  canViewFinancials,
  financialSummary,
  recentOrders,
  topProducts,
  paymentMethods,
  paymentMethodsTotal,
  deliverySummary,
  priceExceptionsCount,
  priceExceptionsTotal,
  periodMode,
  isToday,
  selectedDate,
  fmt,
  fmtFinancial,
  onSelectTab,
}: DashboardOverviewTabProps) {
  const t = useTranslations('dashboard');
  const tCommon = useTranslations('common');
  const tPos = useTranslations('pos');
  const tOrders = useTranslations('orders');

  const profitability = canViewFinancials ? financialSummary?.profitability : undefined;
  const unpaidDeliveryCount = deliverySummary?.totals.unpaidCount ?? 0;
  const unpaidDeliveryAmount = deliverySummary?.totals.pendingTotal ?? 0;
  const unassignedCourierCount = deliverySummary?.unassignedCourierCount ?? 0;
  const hasDeliveryAlert = unpaidDeliveryCount > 0 || unassignedCourierCount > 0;
  const hasPriceAlert = priceExceptionsCount > 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {primaryTiles.map((tile) => (
          <Link
            key={tile.label}
            href={tile.href}
            className={`group rounded-2xl border p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md ${tile.color}`}
          >
            <div className="flex items-start justify-between gap-3">
              <span className="text-sm font-medium text-muted-foreground">{tile.label}</span>
              <span
                className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${tile.iconBg}`}
              >
                <tile.icon size={18} />
              </span>
            </div>
            <p className="mt-3.5 text-2xl font-bold tracking-tight text-foreground sm:text-3xl tabular-nums">
              {tile.value}
            </p>
            <div className="mt-2.5 min-h-6">
              {tile.comparison ||
                (tile.meta && (
                  <span className="text-xs font-medium text-muted-foreground">{tile.meta}</span>
                ))}
            </div>
          </Link>
        ))}
      </div>

      {(secondaryMetrics.length > 0 || profitability) && (
        <div
          className={`grid grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card shadow-sm ${
            secondaryMetrics.length > 0 && profitability
              ? 'sm:grid-cols-2 lg:grid-cols-4'
              : 'sm:grid-cols-3'
          }`}
        >
          {secondaryMetrics.map((metric, index) => (
            <div
              key={metric.label}
              className={`flex items-center gap-3 p-4 ${index > 0 ? 'border-t border-border sm:border-s sm:border-t-0' : ''}`}
            >
              <span
                className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${metric.iconBg}`}
              >
                <metric.icon size={17} />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">{metric.label}</p>
                <div className="mt-0.5 flex flex-wrap items-center gap-2">
                  <p className="text-base font-semibold text-foreground tabular-nums">
                    {metric.value}
                  </p>
                  {metric.comparison}
                </div>
              </div>
            </div>
          ))}

          {profitability && (
            <button
              type="button"
              onClick={() => onSelectTab('sales')}
              className={`flex items-center gap-3 p-4 text-start transition-colors hover:bg-muted/40 ${
                secondaryMetrics.length > 0 ? 'border-t border-border lg:border-s lg:border-t-0' : ''
              }`}
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300">
                <BarChart3 size={17} />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">{t('grossMargin')}</p>
                <div className="mt-0.5 flex flex-wrap items-center gap-2">
                  {profitability.margin_percent !== null ? (
                    <span className="text-base font-semibold text-foreground tabular-nums">
                      {profitability.margin_percent}%
                    </span>
                  ) : (
                    <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                      {t('costIncomplete')}
                    </span>
                  )}
                  {profitability.cost_status === 'partial' && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      {t('partialCost')}
                    </span>
                  )}
                </div>
              </div>
            </button>
          )}

          {secondaryMetrics.length === 0 && profitability && (
            <>
              <button
                type="button"
                onClick={() => onSelectTab('sales')}
                className="flex items-center gap-3 border-t border-border p-4 text-start transition-colors hover:bg-muted/40 sm:border-s sm:border-t-0"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
                  <TrendingUp size={17} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted-foreground">{t('grossProfit')}</p>
                  <p className="mt-0.5 text-base font-semibold text-foreground tabular-nums">
                    {profitability.profit !== null
                      ? fmt(Number(profitability.profit))
                      : t('costUnknown')}
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('sales')}
                className="flex items-center gap-3 border-t border-border p-4 text-start transition-colors hover:bg-muted/40 sm:border-s sm:border-t-0"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-teal-100 text-teal-700 dark:bg-teal-900/50 dark:text-teal-300">
                  <BarChart3 size={17} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted-foreground">{t('aov')}</p>
                  <p className="mt-0.5 text-base font-semibold text-foreground tabular-nums">
                    {fmtFinancial(financialSummary?.averageOrderValue ?? 0)}
                  </p>
                </div>
              </button>
            </>
          )}
        </div>
      )}

      {(hasDeliveryAlert || hasPriceAlert) && (
        <div className="space-y-2">
          {hasDeliveryAlert && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/70 bg-amber-50/80 px-4 py-2.5 text-xs dark:border-amber-800/50 dark:bg-amber-950/30">
              <div className="flex flex-wrap items-center gap-2 text-amber-900 dark:text-amber-200">
                <AlertTriangle size={14} className="shrink-0" />
                {unpaidDeliveryCount > 0 && (
                  <span>
                    {t('alertUnpaidDelivery', {
                      count: unpaidDeliveryCount,
                      amount: fmtFinancial(unpaidDeliveryAmount),
                    })}
                  </span>
                )}
                {unpaidDeliveryCount > 0 && unassignedCourierCount > 0 && <span>·</span>}
                {unassignedCourierCount > 0 && (
                  <span>{t('alertUnassignedCourier', { count: unassignedCourierCount })}</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onSelectTab('delivery')}
                className="flex items-center gap-1 font-semibold text-brand hover:text-brand-hover"
              >
                {t('alertReviewInDelivery')} <ArrowRight size={12} className="rtl-flip" />
              </button>
            </div>
          )}

          {hasPriceAlert && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-300/70 bg-orange-50/80 px-4 py-2.5 text-xs dark:border-orange-800/50 dark:bg-orange-950/30">
              <div className="flex items-center gap-2 text-orange-900 dark:text-orange-200">
                <AlertTriangle size={14} className="shrink-0" />
                <span>
                  {t('alertPriceExceptions', {
                    count: priceExceptionsCount,
                    amount: fmt(priceExceptionsTotal),
                  })}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onSelectTab('operations')}
                className="flex items-center gap-1 font-semibold text-brand hover:text-brand-hover"
              >
                {t('alertReviewInOperations')} <ArrowRight size={12} className="rtl-flip" />
              </button>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-xl bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
                <ClipboardList size={15} />
              </span>
              <h2 className="font-semibold text-foreground">
                {isToday
                  ? t('recentOrders')
                  : periodMode === 'month'
                    ? t('monthOrders')
                    : t('orders')}
              </h2>
            </div>
            <Link
              href={
                periodMode === 'day'
                  ? `/orders?tab=all&date=${encodeURIComponent(selectedDate)}`
                  : '/orders'
              }
              className="flex items-center gap-1 text-xs font-medium text-brand hover:text-brand-hover"
            >
              {t('viewAll')} <ArrowRight size={12} className="rtl-flip" />
            </Link>
          </div>
          {recentOrders.length === 0 ? (
            <div className="flex min-h-40 flex-col items-center justify-center px-6 py-8 text-center">
              <span className="mb-2.5 flex size-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <ClipboardList size={21} />
              </span>
              <p className="text-sm font-medium text-foreground">{t('noOrdersYet')}</p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {recentOrders.map((order) => (
                <Link
                  key={order.id}
                  href={
                    periodMode === 'day'
                      ? `/orders?tab=all&date=${encodeURIComponent(selectedDate)}`
                      : '/orders'
                  }
                  className="flex items-center justify-between px-5 py-3 transition-colors hover:bg-muted/60"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-foreground">
                        #<Ltr>{order.order_number}</Ltr>
                      </span>
                      <span
                        className={`text-xs font-medium ${ORDER_STATUS_COLOR[order.status] || 'text-muted-foreground'}`}
                      >
                        {(() => {
                          const k = (
                            ORDER_STATUS_LABEL_KEYS as Record<string, OrdersKey | undefined>
                          )[order.status];
                          return k ? tOrders(k) : order.status;
                        })()}
                      </span>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {order.customer_name || order.table_name || t('walkIn')}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold text-foreground tabular-nums">
                    {fmt(Number(order.total))}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
                <TrendingUp size={15} />
              </span>
              <h2 className="font-semibold text-foreground">
                {periodMode === 'month'
                  ? t('topProductsMonth')
                  : isToday
                    ? t('topProductsToday')
                    : t('topProducts')}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onSelectTab('sales')}
              className="flex items-center gap-1 text-xs font-medium text-brand hover:text-brand-hover"
            >
              {t('costAndMargins')} <ArrowRight size={12} className="rtl-flip" />
            </button>
          </div>
          {topProducts.length === 0 ? (
            <div className="flex min-h-40 flex-col items-center justify-center px-6 py-8 text-center">
              <span className="mb-2.5 flex size-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <TrendingUp size={21} />
              </span>
              <p className="text-sm font-medium text-foreground">{t('noSalesYet')}</p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {topProducts.map((product) => (
                <div
                  key={product.product_id}
                  className="flex items-center justify-between gap-3 px-5 py-3"
                >
                  <div className="min-w-0">
                    <span className="text-sm font-medium text-foreground">
                      {product.product_name}
                    </span>
                    <p className="text-xs text-muted-foreground">
                      {t('productSoldOrders', {
                        quantity: product.total_quantity,
                        orders: product.order_count,
                      })}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold text-foreground tabular-nums">
                    {fmt(Number(product.total_revenue))}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="flex items-center gap-2.5 border-b border-border px-5 py-3.5">
            <span className="flex size-8 items-center justify-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
              <Wallet size={15} />
            </span>
            <h2 className="font-semibold text-foreground">{t('paymentMethods')}</h2>
          </div>
          <div className="p-5">
            {paymentMethods.length === 0 ? (
              <div className="flex min-h-28 flex-col items-center justify-center text-center">
                <span className="mb-2 flex size-10 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                  <Wallet size={20} />
                </span>
                <p className="text-sm font-medium text-foreground">{t('noPaymentsYet')}</p>
              </div>
            ) : (
              <div className="space-y-3.5">
                {paymentMethods.map((pm) => {
                  const meta = PAYMENT_METHODS.find((m) => m.key === pm.method);
                  const Icon = meta?.icon ?? Wallet;
                  const label = meta
                    ? tPos(BUILT_IN_PAYMENT_KEYS[meta.key])
                    : pm.method === 'wallet'
                      ? tPos('methodWallet')
                      : String(pm.method || tCommon('unknown'));
                  const percent =
                    paymentMethodsTotal > 0
                      ? Math.max(
                          0,
                          Math.min(
                            100,
                            Math.round((Number(pm.total) / paymentMethodsTotal) * 100),
                          ),
                        )
                      : 0;
                  return (
                    <div key={pm.method ?? 'unknown'}>
                      <div className="mb-1.5 flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <Icon size={14} className="text-muted-foreground" />
                          <span className="truncate text-sm font-medium text-foreground">
                            {label}
                          </span>
                        </div>
                        <span className="shrink-0 text-sm font-semibold text-foreground tabular-nums">
                          {fmt(Number(pm.total))}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-brand transition-all"
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                          {t('paymentMethodCount', { count: pm.count, percent })}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-xl bg-cyan-100 text-cyan-700 dark:bg-cyan-900/50 dark:text-cyan-300">
                <Truck size={15} />
              </span>
              <h2 className="font-semibold text-foreground">{t('deliverySummaryTitle')}</h2>
            </div>
            <button
              type="button"
              onClick={() => onSelectTab('delivery')}
              className="flex items-center gap-1 text-xs font-medium text-brand hover:text-brand-hover"
            >
              {t('fullDeliveryReport')} <ArrowRight size={12} className="rtl-flip" />
            </button>
          </div>
          <div className="grid flex-1 grid-cols-1 gap-3 p-5 sm:grid-cols-3">
            <div className="rounded-xl bg-muted/40 p-3.5">
              <p className="text-xs text-muted-foreground">{t('deliveryTotalOrders')}</p>
              <p className="mt-1 text-xl font-bold text-foreground tabular-nums">
                {deliverySummary?.totals.count ?? 0}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t('deliveryCompletedCount', { count: deliverySummary?.totals.completedCount ?? 0 })}
              </p>
            </div>
            <div className="rounded-xl bg-muted/40 p-3.5">
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                {t('deliveryCollected')}
              </p>
              <p className="mt-1 text-lg font-bold text-foreground tabular-nums">
                {fmtFinancial(deliverySummary?.totals.netCollectedTotal ?? 0)}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t('deliveryPaidCountLabel', { count: deliverySummary?.totals.paidCount ?? 0 })}
              </p>
            </div>
            <div className="rounded-xl bg-muted/40 p-3.5">
              <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                {t('deliveryPendingBalance')}
              </p>
              <p className="mt-1 text-lg font-bold text-foreground tabular-nums">
                {fmtFinancial(deliverySummary?.totals.pendingTotal ?? 0)}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t('deliveryUnpaidCountLabel', { count: deliverySummary?.totals.unpaidCount ?? 0 })}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
