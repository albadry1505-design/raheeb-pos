'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, BarChart3, ChefHat, RotateCcw, Tags, TrendingUp, Trophy } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { HIDE_STAFF_SECTIONS_TEMPORARILY } from '@shared/feature-flags';
import type { FinancialSummary, Insights, PeriodMode, TopProduct } from '@/components/dashboard/types';

interface DashboardSalesTabProps {
  canViewFinancials: boolean;
  financialSummary: FinancialSummary | null;
  topProducts: TopProduct[];
  insights: Insights | null;
  periodMode: PeriodMode;
  isToday: boolean;
  fmt: (value: number) => string;
  formatDateTime: (value: string) => string;
}

export function DashboardSalesTab({
  canViewFinancials,
  financialSummary,
  topProducts,
  insights,
  periodMode,
  isToday,
  fmt,
  formatDateTime,
}: DashboardSalesTabProps) {
  const t = useTranslations('dashboard');
  const [showCostDetails, setShowCostDetails] = useState(true);

  return (
    <div className="space-y-4">
      {canViewFinancials && financialSummary?.profitability && (
        <div className="grid grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card shadow-sm sm:grid-cols-3">
          <div className="flex items-center gap-3 p-4 sm:p-5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300">
              <ChefHat size={18} />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">{t('ingredientCost')}</p>
              <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
                {financialSummary.profitability.ingredient_cost !== null
                  ? fmt(Number(financialSummary.profitability.ingredient_cost))
                  : t('costUnknown')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 border-t border-border p-4 sm:border-s sm:border-t-0 sm:p-5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
              <TrendingUp size={18} />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">{t('grossProfit')}</p>
              <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
                {financialSummary.profitability.profit !== null
                  ? fmt(Number(financialSummary.profitability.profit))
                  : t('costUnknown')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 border-t border-border p-4 sm:border-s sm:border-t-0 sm:p-5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300">
              <BarChart3 size={18} />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">{t('grossMargin')}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <p className="text-lg font-semibold text-foreground tabular-nums">
                  {financialSummary.profitability.margin_percent !== null
                    ? `${financialSummary.profitability.margin_percent}%`
                    : t('costUnknown')}
                </p>
                {financialSummary.profitability.cost_status === 'partial' && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                    {t('partialCost')}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
              <TrendingUp size={16} />
            </span>
            <h2 className="font-semibold text-foreground">
              {periodMode === 'month'
                ? t('topProductsMonth')
                : isToday
                  ? t('topProductsToday')
                  : t('topProducts')}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {canViewFinancials && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={showCostDetails}
                  onChange={(e) => setShowCostDetails(e.target.checked)}
                  className="accent-brand"
                />
                {t('showCostDetails')}
              </label>
            )}
            <Link
              href="/products"
              className="flex items-center gap-1 text-xs font-medium text-brand hover:text-brand-hover"
            >
              {t('viewAll')} <ArrowRight size={12} className="rtl-flip" />
            </Link>
          </div>
        </div>
        {topProducts.length === 0 ? (
          <div className="flex min-h-40 flex-col items-center justify-center px-6 py-8 text-center">
            <span className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <TrendingUp size={23} />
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
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-foreground">
                      {product.product_name}
                    </span>
                    {canViewFinancials &&
                      showCostDetails &&
                      product.cost_status === 'partial' && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          {t('partialCost')}
                        </span>
                      )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t('productSoldOrders', {
                      quantity: product.total_quantity,
                      orders: product.order_count,
                    })}
                  </p>
                </div>
                <div className="shrink-0 text-end">
                  <span className="text-sm font-semibold text-foreground tabular-nums">
                    {fmt(Number(product.total_revenue))}
                  </span>
                  {canViewFinancials && showCostDetails && product.cost_status && (
                    <div className="text-xs text-muted-foreground">
                      {product.cost_status === 'unknown' ||
                      product.ingredient_cost === null ||
                      product.ingredient_cost === undefined ? (
                        <span>{t('costUnknown')}</span>
                      ) : (
                        <span>
                          {t('ingredientCostLabel', {
                            amount: fmt(Number(product.ingredient_cost)),
                          })}
                          {product.profit !== null && product.profit !== undefined && (
                            <>
                              {' · '}
                              {t('profitMarginLabel', {
                                profit: fmt(Number(product.profit)),
                                margin:
                                  product.margin_percent !== null &&
                                  product.margin_percent !== undefined
                                    ? `${product.margin_percent}%`
                                    : '—',
                              })}
                            </>
                          )}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div className="flex items-center gap-3">
              <span className="flex size-9 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300">
                <Trophy size={16} />
              </span>
              <h2 className="font-semibold text-foreground">{t('topStaff')}</h2>
            </div>
            {!HIDE_STAFF_SECTIONS_TEMPORARILY && (
              <Link
                href="/staff"
                className="flex items-center gap-1 text-xs font-medium text-brand hover:text-brand-hover"
              >
                {t('viewAll')} <ArrowRight size={12} className="rtl-flip" />
              </Link>
            )}
          </div>
          {(insights?.topStaff.length ?? 0) === 0 ? (
            <div className="flex min-h-40 flex-col items-center justify-center px-6 py-8 text-center">
              <span className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <Trophy size={23} />
              </span>
              <p className="text-sm font-medium text-foreground">{t('noSalesYet')}</p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {insights!.topStaff.map((staff) => (
                <div
                  key={staff.user_id}
                  className="flex items-center justify-between px-5 py-3"
                >
                  <div className="min-w-0">
                    <span className="text-sm font-medium text-foreground">{staff.name}</span>
                    <p className="text-xs text-muted-foreground">
                      {t('staffOrderCount', { orders: staff.orderCount })}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold text-foreground tabular-nums">
                    {fmt(Number(staff.revenue))}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div className="flex items-center gap-3">
              <span className="flex size-9 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-300">
                <Tags size={16} />
              </span>
              <h2 className="font-semibold text-foreground">{t('topCategories')}</h2>
            </div>
            <Link
              href="/products"
              className="flex items-center gap-1 text-xs font-medium text-brand hover:text-brand-hover"
            >
              {t('viewAll')} <ArrowRight size={12} className="rtl-flip" />
            </Link>
          </div>
          {(insights?.topCategories.length ?? 0) === 0 ? (
            <div className="flex min-h-40 flex-col items-center justify-center px-6 py-8 text-center">
              <span className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <Tags size={23} />
              </span>
              <p className="text-sm font-medium text-foreground">{t('noSalesYet')}</p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {insights!.topCategories.map((category) => (
                <div
                  key={category.category_id ?? category.name}
                  className="flex items-center justify-between px-5 py-3"
                >
                  <div className="min-w-0">
                    <span className="text-sm font-medium text-foreground">{category.name}</span>
                    <p className="text-xs text-muted-foreground">
                      {t('categoryQuantitySold', { quantity: category.quantity })}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold text-foreground tabular-nums">
                    {fmt(Number(category.revenue))}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {periodMode === 'month' && canViewFinancials ? (
        <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div>
              <h2 className="flex items-center gap-2 font-semibold text-foreground">
                <span className="flex size-9 items-center justify-center rounded-xl bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300">
                  <RotateCcw size={16} />
                </span>
                {t('refundActivity')}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{t('refundActivityHint')}</p>
            </div>
            <span className="text-sm font-semibold text-red-600 tabular-nums">
              {fmt(financialSummary?.refunded ?? 0)}
            </span>
          </div>
          {(financialSummary?.refunds.length ?? 0) === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              {t('noRefunds')}
            </p>
          ) : (
            <div className="divide-y divide-border">
              {financialSummary!.refunds.map((refund) => (
                <div
                  key={refund.id}
                  className="grid grid-cols-1 gap-2 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-sm font-semibold text-foreground">
                        {t('refundReference', {
                          bill: refund.bill_number,
                          order: refund.order_number,
                        })}
                      </span>
                      <span className="text-xs text-muted-foreground">{refund.method}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t('refundApproved', { name: refund.approved_by_name })}
                      {' · '}
                      {t('refundedAt', { date: formatDateTime(refund.created_at) })}
                      {' · '}
                      {t('collectedAt', { date: formatDateTime(refund.paid_at) })}
                    </p>
                    {refund.reason && (
                      <p className="mt-1 truncate text-xs text-muted-foreground">{refund.reason}</p>
                    )}
                  </div>
                  <span className="text-base font-bold text-red-600 tabular-nums sm:text-end">
                    {fmt(-Number(refund.amount))}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        canViewFinancials && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-card px-4 py-3 text-xs text-muted-foreground">
            <span>{t('refundsMonthOnlyHint')}</span>
            <span className="font-medium text-foreground tabular-nums">
              {t('refunds')}: {fmt(financialSummary?.refunded ?? 0)}
            </span>
          </div>
        )
      )}
    </div>
  );
}
