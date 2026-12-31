'use client';

import Link from 'next/link';
import { Bike, CheckCircle2, MapPin, Truck } from 'lucide-react';
import { useTranslations, type AppConfig } from 'use-intl';
import { Ltr } from '@/components/layout/Ltr';
import { ORDER_STATUS_LABEL_KEYS } from '@/lib/i18n-enums';
import { DeliveryReportPrintButtons } from '@/components/dashboard/DeliveryReportPrintButtons';

export interface DeliveryBucketSummary {
  count: number;
  completedCount: number;
  paidCount?: number;
  unpaidCount?: number;
  partialCount?: number;
  refundedCount?: number;
  deliveryChargeTotal: number;
  orderTotal: number;
  collectedTotal?: number;
  refundedTotal?: number;
  netCollectedTotal?: number;
  pendingTotal?: number;
}

export interface DeliveryZoneSummary extends DeliveryBucketSummary {
  zoneName: string;
}

export interface DeliveryCourierSummary extends DeliveryBucketSummary {
  courierName: string;
  delivery_mode?: 'private' | 'external' | 'unspecified';
}

export interface DeliveryReportOrder {
  id: number;
  order_number: string;
  bill_number: string | null;
  bill_count?: number;
  status: string;
  payment_status: string | null;
  paid_amount?: number;
  refunded_amount?: number;
  net_collected_amount?: number;
  balance?: number;
  created_at: string;
  delivery_mode: 'private' | 'external' | null;
  customer_name: string | null;
  delivery_courier_name: string | null;
  delivery_zone_name: string | null;
  delivery_address: string | null;
  delivery_charge: number;
  total: number;
}

export interface DeliverySummary {
  startDate: string;
  endDate: string;
  deliveryModeFilter?: 'all' | 'private' | 'external';
  completedOnly?: boolean;
  unassignedCourierCount?: number;
  totals: DeliveryBucketSummary;
  byMode: {
    private: DeliveryBucketSummary;
    external: DeliveryBucketSummary;
    unspecified: DeliveryBucketSummary;
  };
  byZone: DeliveryZoneSummary[];
  byCourier: DeliveryCourierSummary[];
  orders: DeliveryReportOrder[];
  totalMatchingOrders: number;
}

type OrdersKey = keyof AppConfig['Messages']['orders'];

const orderStatusColor: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-950/50 dark:text-yellow-300',
  preparing: 'bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300',
  ready: 'bg-green-100 text-green-800 dark:bg-green-950/50 dark:text-green-300',
  served: 'bg-purple-100 text-purple-800 dark:bg-purple-950/50 dark:text-purple-300',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  cancelled: 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300',
};

const paymentStatusColor: Record<string, string> = {
  paid: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  partial: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  unpaid: 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300',
  refunded: 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
  partially_refunded: 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
};

interface DeliveryOrdersReportCardProps {
  summary: DeliverySummary | null;
  fmtFinancial: (value: number) => string;
  formatDateTime: (value: string) => string;
  periodMode: 'day' | 'month' | 'range';
  selectedDate: string;
  modeFilter: 'all' | 'private' | 'external';
  onModeFilterChange: (next: 'all' | 'private' | 'external') => void;
  completedOnly: boolean;
  onCompletedOnlyChange: (next: boolean) => void;
}

export function DeliveryOrdersReportCard({
  summary,
  fmtFinancial,
  formatDateTime,
  periodMode,
  selectedDate,
  modeFilter,
  onModeFilterChange,
  completedOnly,
  onCompletedOnlyChange,
}: DeliveryOrdersReportCardProps) {
  const t = useTranslations('dashboard');
  const tOrders = useTranslations('orders');

  const totals = summary?.totals ?? {
    count: 0,
    completedCount: 0,
    paidCount: 0,
    unpaidCount: 0,
    partialCount: 0,
    refundedCount: 0,
    deliveryChargeTotal: 0,
    orderTotal: 0,
    collectedTotal: 0,
    refundedTotal: 0,
    netCollectedTotal: 0,
    pendingTotal: 0,
  };
  const privateAgg = summary?.byMode.private ?? {
    count: 0,
    completedCount: 0,
    deliveryChargeTotal: 0,
    orderTotal: 0,
  };
  const externalAgg = summary?.byMode.external ?? {
    count: 0,
    completedCount: 0,
    deliveryChargeTotal: 0,
    orderTotal: 0,
  };
  const unspecifiedAgg = summary?.byMode.unspecified ?? {
    count: 0,
    completedCount: 0,
    deliveryChargeTotal: 0,
    orderTotal: 0,
  };

  const orders = summary?.orders ?? [];
  const modeQuery = modeFilter !== 'all' ? `&delivery_mode=${encodeURIComponent(modeFilter)}` : '';
  const ordersHref =
    periodMode === 'day'
      ? `/orders?tab=all&type=delivery${modeQuery}&date=${encodeURIComponent(selectedDate)}`
      : `/orders?tab=all&type=delivery${modeQuery}`;
  const unpaidOrdersHref = `/orders?tab=unpaid&type=delivery${modeQuery}`;

  const paymentLabel = (status: string | null) => {
    switch (status) {
      case 'paid':
        return tOrders('paid');
      case 'partial':
        return tOrders('partiallyPaid');
      case 'refunded':
        return tOrders('refunded');
      case 'partially_refunded':
        return tOrders('partiallyRefunded');
      default:
        return tOrders('unpaidBadge');
    }
  };

  return (
    <div
      data-testid="dashboard-delivery-report-card"
      className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm"
    >
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
            <Truck size={16} />
          </span>
          <div>
            <h2 className="font-semibold text-foreground">{t('deliveryReportTitle')}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('deliveryReportHint')}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {t('deliveryReportPeriodBasisNote')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={tOrders('filterByDeliveryMode')}
            className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs"
          >
            {(
              [
                ['all', tOrders('allDeliveryModes')],
                ['private', tOrders('deliveryModePrivate')],
                ['external', tOrders('deliveryModeExternal')],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onModeFilterChange(key)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  modeFilter === key
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onCompletedOnlyChange(!completedOnly)}
            aria-pressed={completedOnly}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              completedOnly
                ? 'border-emerald-500/40 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-border bg-background text-muted-foreground hover:text-foreground'
            }`}
          >
            <CheckCircle2 size={13} />
            {t('deliveryCompletedOnly')}
          </button>

          <Link
            href={unpaidOrdersHref}
            data-testid="delivery-report-unpaid-link"
            className="rounded-lg border border-amber-500/40 bg-amber-50/70 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200"
          >
            {t('viewUnpaidDeliveries')}
          </Link>

          <Link
            href={ordersHref}
            className="text-xs font-medium text-brand hover:text-brand-hover px-1.5"
          >
            {t('viewAll')}
          </Link>
        </div>
      </div>

      {completedOnly && (
        <div className="border-b border-amber-200/70 bg-amber-50/60 px-5 py-2 text-[11px] text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/25 dark:text-amber-200">
          {t('deliveryCompletedOnlyBalanceHint')}
        </div>
      )}

      {periodMode === 'day' ? (
        <div className="border-b border-border px-5 py-3">
          <DeliveryReportPrintButtons date={selectedDate} />
        </div>
      ) : (
        <div className="border-b border-border bg-muted/20 px-5 py-2 text-[11px] text-muted-foreground">
          {t('deliveryPrintDayOnlyHint')}
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-px border-b border-border bg-border sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <div className="bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">{t('deliveryTotalOrders')}</p>
          <p className="mt-1.5 text-xl font-bold text-foreground tabular-nums">{totals.count}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('deliveryCompletedCount', { count: totals.completedCount })}
          </p>
        </div>

        <div className="bg-card p-4">
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
            {t('deliveryCollected')}
          </p>
          <p
            data-testid="delivery-report-net-collected"
            className="mt-1.5 text-xl font-bold text-foreground tabular-nums"
          >
            {fmtFinancial(totals.netCollectedTotal ?? 0)}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('deliveryRefundedLabel')}:{' '}
            <span className="font-semibold text-foreground tabular-nums">
              {fmtFinancial(totals.refundedTotal ?? 0)}
            </span>{' '}
            · {t('deliveryPaidCountLabel', { count: totals.paidCount ?? 0 })}
          </p>
        </div>

        <div className="bg-card p-4">
          <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
            {t('deliveryPendingBalance')}
          </p>
          <p
            data-testid="delivery-report-pending-balance"
            className="mt-1.5 text-xl font-bold text-foreground tabular-nums"
          >
            {fmtFinancial(totals.pendingTotal ?? 0)}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('deliveryUnpaidCountLabel', { count: totals.unpaidCount ?? 0 })}
            {(totals.partialCount ?? 0) > 0
              ? ` · ${t('deliveryPartialCountLabel', { count: totals.partialCount ?? 0 })}`
              : ''}
          </p>
        </div>

        <div className="bg-card p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-sky-700 dark:text-sky-300">
            <Truck size={13} />
            <span>{tOrders('deliveryModePrivate')}</span>
          </div>
          <p className="mt-1.5 text-xl font-bold text-foreground tabular-nums">
            {privateAgg.count}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('deliveryFeeTotalLabel')}:{' '}
            <span className="font-semibold text-foreground tabular-nums">
              {fmtFinancial(privateAgg.deliveryChargeTotal)}
            </span>
          </p>
        </div>

        <div className="bg-card p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
            <Bike size={13} />
            <span>{tOrders('deliveryModeExternal')}</span>
          </div>
          <p className="mt-1.5 text-xl font-bold text-foreground tabular-nums">
            {externalAgg.count}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('deliveryFeeTotalLabel')}:{' '}
            <span className="font-semibold text-foreground tabular-nums">
              {fmtFinancial(externalAgg.deliveryChargeTotal)}
            </span>
          </p>
        </div>

        <div className="bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">{t('deliveryTotalCost')}</p>
          <p className="mt-1.5 text-xl font-bold text-foreground tabular-nums">
            {fmtFinancial(totals.deliveryChargeTotal)}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('deliveryOrdersSalesTotal')}:{' '}
            <span className="font-semibold text-foreground tabular-nums">
              {fmtFinancial(totals.orderTotal)}
            </span>
          </p>
        </div>
      </div>

      {/* Optional breakdown chips for zones & couriers */}
      {((summary?.byZone.length ?? 0) > 0 ||
        (summary?.byCourier.length ?? 0) > 0 ||
        (summary?.unassignedCourierCount ?? 0) > 0 ||
        unspecifiedAgg.count > 0) && (
        <div className="flex flex-col gap-3 border-b border-border bg-muted/20 px-5 py-3 text-xs">
          {(summary?.byZone.length ?? 0) > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 font-medium text-muted-foreground">
                <MapPin size={12} />
                {t('deliveryByZone')}:
              </span>
              {summary?.byZone.map((zone) => (
                <span
                  key={zone.zoneName}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-foreground"
                >
                  <span className="font-medium">{zone.zoneName}</span>
                  <span className="text-muted-foreground tabular-nums">({zone.count})</span>
                  <span className="font-semibold text-brand tabular-nums">
                    {fmtFinancial(zone.deliveryChargeTotal)}
                  </span>
                </span>
              ))}
            </div>
          )}

          {(summary?.byCourier.length ?? 0) > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 font-medium text-muted-foreground">
                <Bike size={12} />
                {t('deliveryByCourier')}:
              </span>
              {summary?.byCourier.map((courier) => (
                <span
                  key={`${courier.delivery_mode ?? 'unspecified'}:${courier.courierName}`}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${
                    courier.delivery_mode === 'external'
                      ? 'border-amber-500/30 bg-amber-50/70 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200'
                      : 'border-sky-500/30 bg-sky-50/70 text-sky-900 dark:bg-sky-950/30 dark:text-sky-200'
                  }`}
                >
                  <span className="font-medium">{courier.courierName}</span>
                  {courier.delivery_mode && courier.delivery_mode !== 'unspecified' && (
                    <span className="opacity-75">
                      {courier.delivery_mode === 'external'
                        ? tOrders('deliveryModeExternal')
                        : tOrders('deliveryModePrivate')}
                    </span>
                  )}
                  <span className="opacity-75 tabular-nums">({courier.count})</span>
                  <span className="font-semibold tabular-nums">
                    {fmtFinancial(courier.pendingTotal ?? 0)}
                  </span>
                </span>
              ))}
            </div>
          )}

          {(summary?.unassignedCourierCount ?? 0) > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {t('deliveryUnassignedCourierNote', {
                count: summary?.unassignedCourierCount ?? 0,
              })}
            </p>
          )}

          {unspecifiedAgg.count > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {t('deliveryUnspecifiedNote', {
                count: unspecifiedAgg.count,
                fee: fmtFinancial(unspecifiedAgg.deliveryChargeTotal),
              })}
            </p>
          )}
        </div>
      )}

      {/* Delivery Orders Table */}
      {orders.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-sm font-medium text-foreground">{t('noDeliveryOrders')}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-start text-xs">
            <thead className="border-b border-border bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 text-start font-medium">{t('deliveryColOrder')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t('deliveryColCustomer')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t('deliveryColType')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{tOrders('deliveryZone')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('deliveryColCost')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('deliveryColTotal')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t('deliveryColPayment')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t('deliveryColStatus')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('deliveryColTime')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {orders.map((order) => {
                const statusKey = (ORDER_STATUS_LABEL_KEYS as Record<string, OrdersKey>)[
                  order.status
                ];
                const statusBadgeClass =
                  orderStatusColor[order.status] ?? 'bg-muted text-muted-foreground';
                const payClass =
                  paymentStatusColor[order.payment_status ?? 'unpaid'] ??
                  'bg-muted text-muted-foreground';
                return (
                  <tr
                    key={order.id}
                    className="transition-colors hover:bg-muted/30"
                    data-testid={`delivery-report-row-${order.id}`}
                  >
                    <td className="px-4 py-3 font-semibold text-foreground whitespace-nowrap">
                      <Link href={ordersHref} className="hover:text-brand">
                        <Ltr>#{order.order_number}</Ltr>
                      </Link>
                      {order.bill_number && (
                        <div className="text-[11px] font-normal text-muted-foreground">
                          <Ltr>{order.bill_number}</Ltr>
                          {(order.bill_count ?? 0) > 1 ? ` (+${(order.bill_count ?? 1) - 1})` : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 max-w-[200px]">
                      <p className="truncate font-medium text-foreground">
                        {order.customer_name || '—'}
                      </p>
                      {order.delivery_address && (
                        <p className="truncate text-[11px] text-muted-foreground">
                          {order.delivery_address}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {order.delivery_mode === 'external' ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                          <Bike size={11} />
                          {tOrders('deliveryModeExternal')}
                        </span>
                      ) : order.delivery_mode === 'private' ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-sky-100 px-2 py-0.5 text-[11px] font-medium text-sky-800 dark:bg-sky-950/50 dark:text-sky-300">
                          <Truck size={11} />
                          {tOrders('deliveryModePrivate')}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                      {order.delivery_courier_name && (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {tOrders('deliveryCourier')}:{' '}
                          <span className="font-medium text-foreground">
                            {order.delivery_courier_name}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-foreground whitespace-nowrap">
                      {order.delivery_zone_name || '—'}
                    </td>
                    <td className="px-4 py-3 text-end font-semibold text-foreground tabular-nums whitespace-nowrap">
                      {fmtFinancial(order.delivery_charge)}
                    </td>
                    <td className="px-4 py-3 text-end font-medium text-foreground tabular-nums whitespace-nowrap">
                      {fmtFinancial(order.total)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${payClass}`}
                      >
                        {paymentLabel(order.payment_status)}
                      </span>
                      {(order.balance ?? 0) > 0 && (
                        <div className="mt-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 tabular-nums">
                          {tOrders('balance')}: {fmtFinancial(order.balance ?? 0)}
                        </div>
                      )}
                      {(order.refunded_amount ?? 0) > 0 && (
                        <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                          {t('deliveryRefundedLabel')}: {fmtFinancial(order.refunded_amount ?? 0)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${statusBadgeClass}`}
                      >
                        {statusKey ? tOrders(statusKey) : order.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-end text-muted-foreground whitespace-nowrap">
                      {formatDateTime(order.created_at)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
