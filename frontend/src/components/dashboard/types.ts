import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { AppConfig } from 'use-intl';

export type DashboardTabKey = 'overview' | 'operations' | 'sales' | 'delivery';
export type PeriodMode = 'day' | 'month' | 'range';
export type OrdersKey = keyof AppConfig['Messages']['orders'];
export type PosKey = keyof AppConfig['Messages']['pos'];

export interface PaymentMethodBreakdown {
  method: string | null;
  count: number;
  total: number;
}

export interface DailyStats {
  sales: number;
  runningOrders: number;
  pendingOrders: number;
  tablesOccupied: number;
  avgTableTurnMinutes?: number | null;
  paymentMethods: PaymentMethodBreakdown[];
}

export interface DaySummary {
  date: string;
  orders: { count: number; total: number };
  bills: { count: number; total: number; collected: number };
  customers: { new: number };
  paymentMethods: PaymentMethodBreakdown[];
}

export interface RefundActivity {
  id: number;
  amount: number;
  method: string;
  reason: string | null;
  created_at: string;
  bill_number: string;
  paid_at: string;
  order_number: string;
  approved_by_name: string;
}

export interface PeriodProfitability {
  total_quantity: number;
  net_revenue: number;
  known_cost_revenue: number;
  known_cost_quantity: number;
  unknown_cost_quantity: number;
  cost_status: 'known' | 'partial' | 'unknown';
  ingredient_cost: number | null;
  profit: number | null;
  margin_percent: number | null;
}

export interface FinancialSummary {
  startDate: string;
  endDate: string;
  grossCollected: number;
  refunded: number;
  netCollected: number;
  billCount: number;
  refundCount: number;
  averageOrderValue: number;
  paymentMethods: PaymentMethodBreakdown[];
  refunds: RefundActivity[];
  profitability?: PeriodProfitability;
}

export interface TopProduct {
  product_id: number | string;
  product_name: string;
  total_quantity: number;
  total_revenue: number;
  order_count: number;
  net_revenue?: number;
  known_cost_revenue?: number;
  known_cost_quantity?: number;
  unknown_cost_quantity?: number;
  cost_status?: 'known' | 'partial' | 'unknown';
  ingredient_cost?: number | null;
  profit?: number | null;
  margin_percent?: number | null;
}

export interface RecentOrder {
  id: number;
  order_number: string;
  status: string;
  total: number;
  customer_name: string | null;
  table_name: string | null;
  created_at: string;
}

export interface TopStaff {
  user_id: string;
  name: string;
  role: string;
  revenue: number;
  orderCount: number;
}

export interface TopCategory {
  category_id: string | null;
  name: string;
  quantity: number;
  revenue: number;
}

export interface HourBucket {
  hour: number;
  orderCount: number;
}

export interface DayBucket {
  dayIndex: number;
  orderCount: number;
}

export interface Insights {
  windowDays: number;
  aov: number;
  avgPrepTimeMinutes: number | null;
  topStaff: TopStaff[];
  topCategories: TopCategory[];
  busiestHour: HourBucket | null;
  idlestHour: HourBucket | null;
  busiestDayOfWeek: DayBucket | null;
  idlestDayOfWeek: DayBucket | null;
}

export interface WeeklyComparison {
  sales: number;
  averageOrderValue: number;
}

export interface DashboardTile {
  label: string;
  value: string | number;
  icon: LucideIcon;
  color: string;
  iconBg: string;
  href: string;
  comparison?: ReactNode;
  meta?: string;
}

export interface DashboardMetric {
  label: string;
  value: string;
  icon: LucideIcon;
  iconBg: string;
  comparison?: ReactNode;
}

export const ORDER_STATUS_COLOR: Record<string, string> = {
  pending: 'text-yellow-600 dark:text-yellow-400',
  preparing: 'text-blue-600 dark:text-blue-400',
  ready: 'text-green-600 dark:text-green-400',
  served: 'text-purple-600 dark:text-purple-400',
  completed: 'text-muted-foreground',
  cancelled: 'text-red-500 dark:text-red-400',
};

export const BUILT_IN_PAYMENT_KEYS = {
  cash: 'methodCash',
  card: 'methodCard',
} as const satisfies Record<'cash' | 'card', PosKey>;
