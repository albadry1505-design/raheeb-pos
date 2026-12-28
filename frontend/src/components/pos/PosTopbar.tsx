'use client';

import { useState } from 'react';
import PrinterStatus from './PrinterStatus';
import CustomerSearch from './CustomerSearch';
import CustomerTopItems from './CustomerTopItems';
import {
  Banknote,
  CalendarClock,
  CreditCard,
  EllipsisVertical,
  Maximize2,
  Minimize2,
  LockOpen,
  Lock,
  Printer,
  Store,
  UserSearch,
  UtensilsCrossed,
  Zap,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Product, Counter } from '@/lib/types';
import { useTranslations } from 'use-intl';
import { useAuthStore } from '@/store/auth';
import { useCartStore } from '@/store/cart';
import { usePosSettingsStore } from '@/store/pos-settings';

interface Props {
  products: Product[];
  onTopItemSelect: (product: Product) => void;
  showTableButton: boolean;
  tableName: string | null;
  onShowTablePicker: () => void;
  onActionsMenuOpenChange: (open: boolean) => void;
  onShowCashMovement: () => void;
  onShowShift: () => void;
  onShowCloseStaffShift?: () => void;
  onShowDayClose?: () => void;
  canCloseDay?: boolean;
  shiftHasOpenSession: boolean;
  shiftLoading: boolean;
  shiftError: string | null;
  canUseShift: boolean;
  onShowPrintMenu: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  onCustomerModalOpenChange?: (open: boolean) => void;
  scheduledOrderCount?: number;
  blockedScheduledCount?: number;
  onShowScheduledOrders?: () => void;
  scheduledOrdersEnabled?: boolean;
  multiCounterEnabled?: boolean;
  counters?: Counter[];
  activeCounter?: Counter | null;
  onSelectCounter?: (counter: Counter | null) => void;
  paymentQueueCount?: number;
  paymentQueueBlockedCount?: number;
  onShowPaymentQueue?: () => void;
  rushMode?: boolean;
  onToggleRushMode?: () => void;
}

export default function PosTopbar({
  products,
  onTopItemSelect,
  showTableButton,
  tableName,
  onShowTablePicker,
  onActionsMenuOpenChange,
  onShowCashMovement,
  onShowShift,
  onShowCloseStaffShift,
  onShowDayClose,
  canCloseDay = false,
  shiftHasOpenSession,
  shiftLoading,
  shiftError,
  canUseShift,
  onShowPrintMenu,
  fullscreen,
  onToggleFullscreen,
  onCustomerModalOpenChange,
  scheduledOrderCount = 0,
  blockedScheduledCount = 0,
  onShowScheduledOrders,
  scheduledOrdersEnabled = false,
  multiCounterEnabled = false,
  counters = [],
  activeCounter = null,
  onSelectCounter,
  paymentQueueCount = 0,
  paymentQueueBlockedCount = 0,
  onShowPaymentQueue,
  rushMode = false,
  onToggleRushMode,
}: Props) {
  const t = useTranslations('pos');
  const tDashboard = useTranslations('dashboard');
  const tProducts = useTranslations('products');
  const lock = useAuthStore((s) => s.lock);
  const hasCustomer = useCartStore((s) => Boolean(s.customer));
  const orderType = useCartStore((s) => s.orderType);
  const customerMandatory = usePosSettingsStore((s) => s.customerMandatory);
  const [customerExpanded, setCustomerExpanded] = useState(false);

  const showFullCustomerSearch =
    orderType === 'delivery' || customerMandatory || hasCustomer || customerExpanded;
  const showScheduledMenuItem =
    (scheduledOrdersEnabled || scheduledOrderCount > 0 || blockedScheduledCount > 0) &&
    Boolean(onShowScheduledOrders);
  const showPaymentQueueMenuItem =
    multiCounterEnabled && Boolean(onShowPaymentQueue);
  const hasMoreMenuAlert =
    blockedScheduledCount > 0 || paymentQueueBlockedCount > 0 || Boolean(shiftError);

  return (
    <div className="flex flex-col gap-1.5 border-b bg-card shrink-0 px-3 py-2 sm:px-4 sm:py-2">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <div className="flex-1 min-w-0">
          {showFullCustomerSearch ? (
            <CustomerSearch variant="topbar" onModalOpenChange={onCustomerModalOpenChange} />
          ) : (
            <button
              type="button"
              onClick={() => setCustomerExpanded(true)}
              data-testid="pos-customer-expand-btn"
              className="touch-target inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              title={t('customer')}
            >
              <UserSearch size={16} />
              <span>{t('customer')}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {showTableButton && (
            <button
              type="button"
              onClick={onShowTablePicker}
              data-testid="cart-table-button"
              className="touch-target shrink-0 gap-2 rounded-lg border border-border bg-card ps-1.5 pe-3 text-sm font-semibold text-foreground transition-colors hover:bg-muted active:bg-muted whitespace-nowrap"
              title={t('selectTable')}
              aria-label={tableName ? t('tableLabel', { name: tableName }) : t('selectTable')}
            >
              <span className="flex size-8 items-center justify-center rounded-md bg-yellow-400 text-yellow-950">
                <UtensilsCrossed size={16} />
              </span>
              <span className="text-base font-bold tabular-nums">{tableName ?? '—'}</span>
              <span
                aria-hidden="true"
                className="hidden sm:inline-flex rounded border border-current px-1 text-[10px] font-mono opacity-60"
              >
                F2
              </span>
            </button>
          )}

          {multiCounterEnabled && counters && counters.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-testid="pos-counter-selector-btn"
                  className="touch-target shrink-0 gap-1.5 rounded-lg border border-border bg-card px-2.5 text-sm font-medium text-foreground hover:bg-muted active:bg-muted whitespace-nowrap"
                  title={t('selectCounter')}
                >
                  <Store size={15} className="text-brand" />
                  <span className="hidden sm:inline">
                    {activeCounter ? activeCounter.name : t('selectCounter')}
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {counters.map((c) => (
                  <DropdownMenuItem
                    key={c.id}
                    data-testid={`pos-counter-option-${c.id}`}
                    onClick={() => onSelectCounter?.(c)}
                    className="flex items-center justify-between cursor-pointer"
                  >
                    <span className="font-medium">{c.name}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground uppercase font-semibold">
                      {c.role}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {canUseShift && (
            <button
              type="button"
              data-testid="pos-topbar-shift-btn"
              onClick={onShowShift}
              disabled={shiftLoading}
              title={shiftError ?? (shiftHasOpenSession ? tDashboard('closeShiftSession') : tDashboard('openShift'))}
              className={`touch-target shrink-0 gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                shiftHasOpenSession
                  ? 'border-emerald-500/50 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-950/70'
                  : 'border-border bg-card text-foreground hover:bg-muted active:bg-muted'
              }`}
            >
              {shiftHasOpenSession ? <Lock size={14} /> : <LockOpen size={14} />}
              <span className="hidden md:inline">
                {shiftHasOpenSession ? tDashboard('closeShiftSession') : tDashboard('openShift')}
              </span>
            </button>
          )}

          <div className="shrink-0">
            <PrinterStatus />
          </div>

          <DropdownMenu onOpenChange={onActionsMenuOpenChange}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid="pos-more-actions-btn"
                className="relative touch-target shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted active:bg-muted"
                title={t('moreActions')}
                aria-label={t('moreActions')}
              >
                <EllipsisVertical size={16} />
                {hasMoreMenuAlert && (
                  <span
                    data-testid="pos-more-actions-alert-dot"
                    aria-hidden="true"
                    className="absolute -top-1 -end-1 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-card"
                  />
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {onToggleRushMode && (
                <DropdownMenuItem
                  data-testid="pos-rush-mode-toggle"
                  onSelect={() => onToggleRushMode()}
                >
                  <Zap size={16} className={rushMode ? 'text-brand fill-current' : 'text-amber-500'} />
                  <span>{t('rushMode')}</span>
                  {rushMode && (
                    <span className="ms-auto rounded bg-brand/15 px-1.5 py-0.5 text-[10px] font-bold text-brand">
                      ON
                    </span>
                  )}
                </DropdownMenuItem>
              )}
              {showScheduledMenuItem && onShowScheduledOrders && (
                <DropdownMenuItem
                  data-testid="pos-scheduled-orders-btn"
                  onSelect={onShowScheduledOrders}
                >
                  <CalendarClock size={16} />
                  <span>{t('scheduledOrders')}</span>
                  {scheduledOrderCount > 0 && (
                    <span
                      data-testid={
                        blockedScheduledCount > 0
                          ? 'pos-scheduled-blocked-badge'
                          : 'pos-scheduled-count-badge'
                      }
                      className={`ms-auto inline-flex min-w-5 h-5 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ${
                        blockedScheduledCount > 0 ? 'bg-red-600 text-white' : 'bg-brand text-white'
                      }`}
                    >
                      {scheduledOrderCount}
                    </span>
                  )}
                </DropdownMenuItem>
              )}
              {showPaymentQueueMenuItem && onShowPaymentQueue && (
                <DropdownMenuItem
                  data-testid="pos-payment-queue-btn"
                  onSelect={onShowPaymentQueue}
                >
                  <CreditCard size={16} />
                  <span>{t('paymentQueue')}</span>
                  {paymentQueueCount > 0 && (
                    <span
                      data-testid={
                        paymentQueueBlockedCount > 0
                          ? 'pos-payment-queue-blocked-badge'
                          : 'pos-payment-queue-count-badge'
                      }
                      className={`ms-auto inline-flex min-w-5 h-5 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ${
                        paymentQueueBlockedCount > 0 ? 'bg-red-600 text-white' : 'bg-brand text-white'
                      }`}
                    >
                      {paymentQueueCount}
                    </span>
                  )}
                </DropdownMenuItem>
              )}
              {(onToggleRushMode || showScheduledMenuItem || showPaymentQueueMenuItem) && (
                <DropdownMenuSeparator />
              )}
              <DropdownMenuItem onSelect={onShowCashMovement}>
                <Banknote size={16} />
                {tDashboard('cashMovement')}
              </DropdownMenuItem>
              {canUseShift && (
                <DropdownMenuItem
                  onSelect={onShowShift}
                  disabled={shiftLoading}
                  title={shiftError ?? undefined}
                >
                  {shiftHasOpenSession ? <Lock size={16} /> : <LockOpen size={16} />}
                  {shiftHasOpenSession ? tDashboard('closeShiftSession') : tDashboard('openShift')}
                </DropdownMenuItem>
              )}
              {canUseShift && !shiftHasOpenSession && onShowCloseStaffShift && (
                <DropdownMenuItem
                  onSelect={onShowCloseStaffShift}
                  disabled={shiftLoading}
                  title={shiftError ?? undefined}
                >
                  <Lock size={16} />
                  {tDashboard('closeShiftSession')}
                </DropdownMenuItem>
              )}
              {canCloseDay && onShowDayClose && (
                <DropdownMenuItem onSelect={onShowDayClose}>
                  <Lock size={16} />
                  {tDashboard('closeShift')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onShowPrintMenu}>
                <Printer size={16} />
                {tProducts('printMenu')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-testid="pos-lock-button"
                onSelect={() => {
                  void lock();
                }}
              >
                <Lock size={16} />
                {t('lockTerminal')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onToggleFullscreen}>
                {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                {fullscreen ? t('exitFullscreen') : t('enterFullscreen')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Show customer favorites row only when a customer is selected to preserve screen space. */}
      {hasCustomer && <CustomerTopItems products={products} onSelect={onTopItemSelect} />}
    </div>
  );
}
