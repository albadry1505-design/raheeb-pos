'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Bike, CheckCircle2, MapPin, Truck } from 'lucide-react';
import { useTranslations, type AppConfig } from 'use-intl';
import { Ltr } from '@/components/layout/Ltr';
import { ORDER_STATUS_LABEL_KEYS } from '@/lib/i18n-enums';

export interface DeliveryBucketSummary {
  count: number;
  completedCount: number;
  deliveryChargeTotal: number;
  orderTotal: number;
}

export interface DeliveryZoneSummary extends DeliveryBucketSummary {
  zoneName: string;
}

export interface DeliveryCourierSummary extends DeliveryBucketSummary {
  courierName: string;
}

export interface DeliveryReportOrder {
  id: number;
  order_number: string;
  bill_number: string | null;
  status: string;
  payment_status: string | null;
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

interface DeliveryOrdersReportCardProps {
  summary: DeliverySummary | null;
  fmtFinancial: (value: number) => string;
  formatDateTime: (value: string) => string;
  periodMode: 'day' | 'month' | 'range';
  selectedDate: string;
}

export function DeliveryOrdersReportCard({
  summary,
  fmtFinancial,
  formatDateTime,
  periodMode,
  selectedDate,
}: DeliveryOrdersReportCardProps) {
  const t = useTranslations('dashboard');
  const tOrders = useTranslations('orders');
  const [modeFilter, setModeFilter] = useState<'all' | 'private' | 'external'>('all');
  const [completedOnly, setCompletedOnly] = useState(false);

  const totals = summary?.totals ?? {
    count: 0,
    completedCount: 0,
    deliveryChargeTotal: 0,
    orderTotal: 0,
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

  const filteredOrders = (summary?.orders ?? []).filter((order) => {
    if (modeFilter !== 'all' && order.delivery_mode !== modeFilter) return false;
    if (completedOnly && order.status !== 'completed') return false;
    return true;
  });

  const ordersHref =
    periodMode === 'day'
      ? `/orders?tab=all&type=delivery&date=${encodeURIComponent(selectedDate)}`
      : '/orders?tab=all&type=delivery';

  return (
    <div
      data-testid="dashboard-delivery-report-card"
      className="mt-5 overflow-hidden rounded-2xl border border-border bg-card shadow-sm"
    >
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
            <Truck size={16} />
          </span>
          <div>
            <h2 className="font-semibold text-foreground">{t('deliveryReportTitle')}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('deliveryReportHint')}</p>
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
                onClick={() => setModeFilter(key)}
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
            onClick={() => setCompletedOnly((prev) => !prev)}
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
            href={ordersHref}
            className="text-xs font-medium text-brand hover:text-brand-hover px-1.5"
          >
            {t('viewAll')}
          </Link>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-px border-b border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
        <div className="bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">{t('deliveryTotalOrders')}</p>
          <p className="mt-1.5 text-xl font-bold text-foreground tabular-nums">{totals.count}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('deliveryCompletedCount', { count: totals.completedCount })}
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

      {/* Optional breakdown chips for zones & external couriers */}
      {((summary?.byZone.length ?? 0) > 0 ||
        (summary?.byCourier.length ?? 0) > 0 ||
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
                  key={courier.courierName}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-50/70 px-2.5 py-1 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                >
                  <span className="font-medium">{courier.courierName}</span>
                  <span className="opacity-75 tabular-nums">({courier.count})</span>
                  <span className="font-semibold tabular-nums">
                    {fmtFinancial(courier.deliveryChargeTotal)}
                  </span>
                </span>
              ))}
            </div>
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
      {filteredOrders.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-sm font-medium text-foreground">{t('noDeliveryOrders')}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-start text-xs">
            <thead className="border-b border-border bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 text-start font-medium">{t('deliveryColOrder')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t('deliveryColCustomer')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t('deliveryColType')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{tOrders('deliveryZone')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('deliveryColCost')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('deliveryColTotal')}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t('deliveryColStatus')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('deliveryColTime')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredOrders.map((order) => {
                const statusKey = (ORDER_STATUS_LABEL_KEYS as Record<string, OrdersKey>)[
                  order.status
                ];
                const statusBadgeClass =
                  orderStatusColor[order.status] ?? 'bg-muted text-muted-foreground';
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
