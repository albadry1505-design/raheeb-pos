'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  ShoppingCart,
  ClipboardList,
  Package,
  Grid3X3,
  Users,
  UserCog,
  Settings,
  LogOut,
  ChefHat,
  UserCircle,
  MessageCircle,
  LifeBuoy,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  Sun,
  Moon,
  Monitor,
  Boxes,
  Receipt,
  Lock,
  KeyRound,
  Clock,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations, type AppConfig } from 'use-intl';
import { useAuthStore } from '@/store/auth';
import {
  CLOUD_ACCOUNT_STATUS_CHANGED_EVENT,
  useCloudAttentionStore,
} from '@/store/cloud-attention';
import { usePosSettingsStore } from '@/store/pos-settings';
import { usePosCategoriesStore } from '@/store/pos-categories';
import { getLandingPage } from '@/components/layout/AuthGuard';
import api from '@/lib/api';
import { normalizePathname } from '@/lib/utils';
import { sortCategories } from '@/lib/pos-sort';
import { getSidebarCategoryColorClasses } from '@/lib/category-colors';
import { useConfirm } from '@/hooks/use-confirm';
import { useThemeModeToggle } from '@/hooks/useThemeModeToggle';
import type { PermissionId } from '@shared/permissions';
import { HIDE_STAFF_SECTIONS_TEMPORARILY } from '../../../../shared/feature-flags';
import { tenantCan } from '@/lib/permissions';
import { AccountCredentialsDialog } from '@/components/auth/AccountCredentialsDialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';

// Leaf keys of the `nav` message namespace (use-intl resolves leaf keys
// within the namespace scope, so no dotted keys).
type NavKey = keyof AppConfig['Messages']['nav'];

interface NavItem {
  href: string;
  labelKey: NavKey;
  icon: LucideIcon;
  permission: PermissionId;
  businessTypes: string[] | null;
}

// null = show for all business types
const ALL_NAV_ITEMS: NavItem[] = [
  { href: '/pos', labelKey: 'pos', icon: ShoppingCart, permission: 'pos.use', businessTypes: null },
  {
    href: '/dashboard',
    labelKey: 'dashboard',
    icon: LayoutDashboard,
    permission: 'dashboard.view',
    businessTypes: null,
  },
  {
    href: '/orders',
    labelKey: 'orders',
    icon: ClipboardList,
    permission: 'orders.read',
    businessTypes: null,
  },
  {
    href: '/whatsapp',
    labelKey: 'whatsapp',
    icon: MessageCircle,
    permission: 'whatsapp.use',
    businessTypes: null,
  },
  {
    href: '/products',
    labelKey: 'products',
    icon: Package,
    permission: 'catalog.manage',
    businessTypes: null,
  },
  {
    href: '/inventory',
    labelKey: 'inventory',
    icon: Boxes,
    permission: 'inventory.view',
    businessTypes: null,
  },
  {
    href: '/expenses',
    labelKey: 'expenses',
    icon: Receipt,
    permission: 'expenses.view',
    businessTypes: null,
  },
  {
    href: '/tables',
    labelKey: 'tables',
    icon: Grid3X3,
    permission: 'tables.view',
    businessTypes: ['restaurant'],
  },
  {
    href: '/settings?tab=kds',
    labelKey: 'kds',
    icon: ChefHat,
    permission: 'kitchen.stations.manage',
    businessTypes: ['restaurant'],
  },
  {
    href: '/customers',
    labelKey: 'customers',
    icon: Users,
    permission: 'customers.view',
    businessTypes: null,
  },
  {
    href: '/staff',
    labelKey: 'staff',
    icon: UserCog,
    permission: 'staff.view',
    businessTypes: null,
  },
  {
    href: '/timeclock',
    labelKey: 'timeclock',
    icon: Clock,
    permission: 'staff.timeclock.use',
    businessTypes: null,
  },
  {
    href: '/settings',
    labelKey: 'settings',
    icon: Settings,
    permission: 'settings.view',
    businessTypes: null,
  },
];

const MANAGEMENT_ROUTE_PREFIXES = new Set([
  '/customers',
  '/inventory',
  '/expenses',
  '/whatsapp',
  '/staff',
  '/timeclock',
  '/settings',
]);

function getCategoryAccentBarClass(color: string | null | undefined): string {
  switch (color) {
    case 'orange':
      return 'border-s-orange-500';
    case 'amber':
      return 'border-s-amber-500';
    case 'yellow':
      return 'border-s-yellow-400';
    case 'green':
    case 'emerald':
      return 'border-s-emerald-500';
    case 'lime':
      return 'border-s-lime-500';
    case 'teal':
      return 'border-s-teal-500';
    case 'cyan':
      return 'border-s-cyan-500';
    case 'sky':
      return 'border-s-sky-500';
    case 'blue':
      return 'border-s-blue-500';
    case 'indigo':
      return 'border-s-indigo-500';
    case 'violet':
    case 'purple':
      return 'border-s-violet-500';
    case 'fuchsia':
    case 'pink':
      return 'border-s-pink-500';
    case 'rose':
      return 'border-s-rose-500';
    case 'red':
      return 'border-s-red-500';
    default:
      return 'border-s-brand';
  }
}

export default function AppSidebar() {
  const pathname = usePathname();
  const { user, currentTenant, logout, lock } = useAuthStore();
  const { tablesRequired, kdsEnabled, whatsappEnabled, setKdsEnabled, setWhatsappEnabled } =
    usePosSettingsStore();
  const { isMobile, setOpenMobile } = useSidebar();
  const t = useTranslations('nav');
  const tAuth = useTranslations('auth');
  const tPos = useTranslations('pos');
  const tCommon = useTranslations('common');
  const { confirm, ConfirmDialog } = useConfirm();
  const canManageCloudAccount = tenantCan(currentTenant, 'cloud.account.manage');
  const cloudAttentionTenantId = useCloudAttentionStore((s) => s.tenantId);
  const cloudNeedsAttention = useCloudAttentionStore((s) => s.anyNeedsAttention);
  const refreshCloudAttention = useCloudAttentionStore((s) => s.refreshForTenant);
  const settingsNeedsAttention =
    canManageCloudAccount &&
    currentTenant?.id != null &&
    cloudAttentionTenantId === currentTenant.id &&
    cloudNeedsAttention;
  const settingsAttentionDescId = useId();
  const [credentialsOpen, setCredentialsOpen] = useState(false);
  const [managementOpen, setManagementOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('raheeb_sidebar_management_open') === '1';
    } catch {
      return false;
    }
  });
  const toggleManagementOpen = () => {
    setManagementOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('raheeb_sidebar_management_open', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };
  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };
  const tSettings = useTranslations('settings');
  const { mode: themeMode, cycle: cycleThemeMode } = useThemeModeToggle();
  const themeModeIcon = themeMode === 'light' ? Sun : themeMode === 'dark' ? Moon : Monitor;
  const themeModeLabel =
    themeMode === 'light'
      ? tSettings('themeLight')
      : themeMode === 'dark'
        ? tSettings('themeDark')
        : tSettings('themeSystem');
  const ThemeModeIcon = themeModeIcon;

  const businessType = currentTenant?.business_type || 'restaurant';
  const navItems = ALL_NAV_ITEMS.filter((item) => {
    if (HIDE_STAFF_SECTIONS_TEMPORARILY && (item.href === '/staff' || item.href === '/timeclock')) {
      return false;
    }
    if (item.href === '/tables' && !tablesRequired) return false;
    // Hide KDS settings navigation when KDS is disabled.
    if (item.href === '/settings?tab=kds' && !kdsEnabled) return false;
    // WhatsApp integration not enabled on this tenant → hide the nav entry.
    if (item.href === '/whatsapp' && !whatsappEnabled) return false;
    const permitted =
      item.href === '/staff'
        ? tenantCan(currentTenant, 'staff.view') || tenantCan(currentTenant, 'authorization.manage')
        : item.href === '/timeclock'
          ? tenantCan(currentTenant, 'staff.timeclock.use') ||
            tenantCan(currentTenant, 'staff.payroll.view') ||
            tenantCan(currentTenant, 'staff.payroll.manage')
          : item.href === '/settings'
          ? [
              'settings.view',
              'settings.manage',
              'tax-packs.view-test',
              'tax-configuration.manage',
              'tax-packs.manage',
              'printers.manage',
              'print-templates.view',
              'print-templates.manage',
              'payment-methods.manage',
              'cloud.manage',
              'cloud.account.manage',
              'google-drive.manage',
              'database.manage',
              'mobile-access.manage',
              'kitchen.stations.manage',
              'whatsapp.manage',
            ].some((permission) => tenantCan(currentTenant, permission as PermissionId))
          : tenantCan(currentTenant, item.permission);
    return permitted && (item.businessTypes === null || item.businessTypes.includes(businessType));
  });
  const homeHref = getLandingPage(currentTenant);
  const isPosPage = normalizePathname(pathname) === '/pos';
  const {
    categories: posCategories,
    productCounts: posProductCounts,
    totalProductCount: posTotalProductCount,
    selectedCategory: posSelectedCategory,
    setSelectedCategory: setPosSelectedCategory,
    categorySort: posCategorySort,
    sidebarView: posSidebarView,
    setSidebarView: setPosSidebarView,
  } = usePosCategoriesStore();
  const isPosCategoriesMode = isPosPage && posSidebarView === 'categories';

  const dailyNavItems = useMemo(
    () => navItems.filter((item) => !MANAGEMENT_ROUTE_PREFIXES.has(item.href.split('?')[0])),
    [navItems],
  );
  const managementNavItems = useMemo(
    () => navItems.filter((item) => MANAGEMENT_ROUTE_PREFIXES.has(item.href.split('?')[0])),
    [navItems],
  );
  const isOnManagementRoute = useMemo(
    () =>
      managementNavItems.some((item) => {
        const [hrefPath, hrefQuery] = item.href.split('?');
        return !hrefQuery && (pathname === hrefPath || pathname?.startsWith(hrefPath + '/'));
      }),
    [managementNavItems, pathname],
  );
  const showManagementItems = managementOpen || isOnManagementRoute;

  const posCategoryById = useMemo(
    () => new Map(posCategories.map((cat) => [String(cat.id), cat])),
    [posCategories],
  );
  const posSortedRootCategories = useMemo(
    () =>
      sortCategories(
        posCategories.filter((cat) => cat.is_active !== false && !cat.parent_id),
        posCategorySort,
      ),
    [posCategories, posCategorySort],
  );
  const posSelectedCategoryObj = posSelectedCategory
    ? posCategoryById.get(String(posSelectedCategory))
    : null;
  const posActiveRootId = posSelectedCategoryObj
    ? posSelectedCategoryObj.parent_id &&
      posCategoryById.has(String(posSelectedCategoryObj.parent_id))
      ? String(posSelectedCategoryObj.parent_id)
      : String(posSelectedCategoryObj.id)
    : posSelectedCategory;

  useEffect(() => {
    if (!currentTenant) return;
    if (tenantCan(currentTenant, 'settings.view')) {
      api
        .get('/settings/kds_enabled')
        .then((res) => setKdsEnabled(res.data.setting?.value !== 'false'))
        .catch(() => {});
    }
    if (tenantCan(currentTenant, 'whatsapp.use')) {
      // Sync WhatsApp status so the sidebar only shows the entry when enabled.
      api
        .get('/whatsapp/status')
        .then((res) => setWhatsappEnabled(!!res.data?.enabled))
        .catch(() => {});
    } else {
      setWhatsappEnabled(false);
    }
  }, [currentTenant, setKdsEnabled, setWhatsappEnabled]);

  useEffect(() => {
    void refreshCloudAttention(currentTenant);
    if (!canManageCloudAccount) return;
    const handleStatusChanged = () => {
      void refreshCloudAttention(currentTenant, { force: true });
    };
    window.addEventListener(CLOUD_ACCOUNT_STATUS_CHANGED_EVENT, handleStatusChanged);
    return () => {
      window.removeEventListener(CLOUD_ACCOUNT_STATUS_CHANGED_EVENT, handleStatusChanged);
    };
  }, [canManageCloudAccount, currentTenant, refreshCloudAttention]);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            {isPosCategoriesMode ? (
              <SidebarMenuButton
                type="button"
                size="lg"
                data-testid="pos-sidebar-back-to-menu"
                onClick={() => setPosSidebarView('menu')}
                tooltip={tPos('backToMainMenu')}
                className="h-auto min-h-[52px] rounded-xl border border-sidebar-border/80 bg-sidebar-accent/40 hover:bg-sidebar-accent/70 px-3.5 py-3 transition-colors group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-2!"
              >
                <ChevronLeft className="size-5 shrink-0 text-brand rtl-flip" />
                <div className="flex flex-col gap-0.5 min-w-0 leading-none text-start group-data-[collapsible=icon]:hidden">
                  <span className="text-sm font-bold text-brand leading-tight truncate">
                    {tPos('backToMainMenu')}
                  </span>
                  <span className="text-xs text-muted-foreground leading-tight truncate">
                    {t('pos')}
                  </span>
                </div>
              </SidebarMenuButton>
            ) : (
              <SidebarMenuButton size="lg" asChild>
                <Link href={homeHref}>
                  <div className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-md overflow-hidden">
                    <img
                      src="/logo.svg"
                      alt={tCommon('logoAlt')}
                      className="size-8 object-contain"
                    />
                  </div>
                  <div className="flex flex-col gap-0.5 min-w-0 leading-none">
                    <span className="font-semibold truncate">
                      {currentTenant?.business_name || tCommon('brandName')}
                    </span>
                  </div>
                </Link>
              </SidebarMenuButton>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {isPosCategoriesMode ? (
          <div className="flex flex-col min-h-0 flex-1">
            <div className="px-3.5 pt-2.5 pb-1.5 text-xs font-semibold text-muted-foreground group-data-[collapsible=icon]:hidden">
              {tPos('categoriesHeading')} ({posSortedRootCategories.length})
            </div>
            <div
              data-testid="pos-sidebar-categories"
              className="flex flex-col gap-2 px-2.5 pb-3 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:px-1.5"
            >
              <button
                type="button"
                onClick={() => {
                  setPosSelectedCategory(null);
                  closeMobile();
                }}
                title={tPos('allCategories')}
                className={`w-full min-h-[56px] flex items-center justify-between gap-2 rounded-xl px-4 py-3 text-[15px] font-bold border transition-all cursor-pointer touch-manipulation active:scale-[0.98] group-data-[collapsible=icon]:size-9 group-data-[collapsible=icon]:min-h-0 group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:text-xs ${
                  !posActiveRootId
                    ? 'bg-brand text-white border-brand shadow-sm'
                    : 'bg-card text-foreground border-border hover:bg-muted dark:bg-zinc-800/80 dark:text-zinc-100 dark:border-zinc-700/60 dark:hover:bg-zinc-700/80'
                }`}
              >
                <span className="truncate group-data-[collapsible=icon]:hidden">
                  {tPos('allCategories')}
                </span>
                <span
                  className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-bold tabular-nums group-data-[collapsible=icon]:hidden ${
                    !posActiveRootId
                      ? 'bg-white/20 text-white'
                      : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {posTotalProductCount}
                </span>
                <span className="hidden group-data-[collapsible=icon]:inline">
                  {tPos('allCategories').substring(0, 2)}
                </span>
              </button>
              {posSortedRootCategories
                .filter((cat) => cat.id != null)
                .map((cat) => {
                  const isSelected =
                    posActiveRootId != null && String(posActiveRootId) === String(cat.id);
                  const colorClasses = getSidebarCategoryColorClasses(cat.color);
                  const accentBar = getCategoryAccentBarClass(cat.color);
                  const count = posProductCounts[String(cat.id)] ?? 0;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setPosSelectedCategory(String(cat.id));
                        closeMobile();
                      }}
                      title={cat.name}
                      className={`w-full min-h-[56px] flex items-center justify-between gap-2 rounded-xl border border-s-4 px-3.5 py-3 text-[15px] font-bold transition-all cursor-pointer touch-manipulation active:scale-[0.98] group-data-[collapsible=icon]:size-9 group-data-[collapsible=icon]:min-h-0 group-data-[collapsible=icon]:border-s group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:text-xs ${
                        isSelected
                          ? `${colorClasses.activeBg} ${colorClasses.activeText} ${colorClasses.activeBorder} border-s-white/70`
                          : `bg-card dark:bg-zinc-900/90 text-foreground dark:text-zinc-100 border-border dark:border-zinc-800 ${accentBar} hover:bg-muted dark:hover:bg-zinc-800/90`
                      }`}
                    >
                      <span className="truncate group-data-[collapsible=icon]:hidden">{cat.name}</span>
                      <span
                        className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-bold tabular-nums group-data-[collapsible=icon]:hidden ${
                          isSelected
                            ? 'bg-white/20 text-white'
                            : 'bg-muted dark:bg-zinc-800 text-muted-foreground'
                        }`}
                      >
                        {count}
                      </span>
                      <span className="hidden group-data-[collapsible=icon]:inline">
                        {cat.name.substring(0, 2)}
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>
        ) : (
          <SidebarGroup>
            <SidebarGroupContent>
              {isPosPage && (
                <div className="mb-2">
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        type="button"
                        data-testid="pos-sidebar-back-to-categories"
                        onClick={() => setPosSidebarView('categories')}
                        tooltip={tPos('backToCategories')}
                        className="min-h-[44px] bg-brand/10 text-brand hover:bg-brand/20 font-bold"
                      >
                        <LayoutGrid className="size-4 shrink-0" />
                        <span>{tPos('backToCategories')}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </div>
              )}
              <nav aria-label={tCommon('menu')}>
                <SidebarMenu>
                  {dailyNavItems.map((item) => {
                    const [hrefPath, hrefQuery] = item.href.split('?');
                    const isActive =
                      !hrefQuery && (pathname === hrefPath || pathname?.startsWith(hrefPath + '/'));
                    return (
                      <SidebarMenuItem key={item.href}>
                        <SidebarMenuButton
                          asChild
                          isActive={isActive}
                          tooltip={t(item.labelKey)}
                          className="min-h-[42px]"
                        >
                          <Link
                            href={item.href}
                            onClick={() => {
                              if (isPosPage && item.href === '/pos') {
                                setPosSidebarView('categories');
                              }
                              closeMobile();
                            }}
                          >
                            <span className="relative flex size-4 shrink-0 items-center justify-center">
                              <item.icon className="size-4 shrink-0" />
                            </span>
                            <span>{t(item.labelKey)}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>

                {managementNavItems.length > 0 && (
                  <div className="mt-3 pt-2 border-t border-sidebar-border/70">
                    <button
                      type="button"
                      onClick={toggleManagementOpen}
                      aria-expanded={showManagementItems}
                      data-testid="sidebar-management-toggle"
                      className="w-full min-h-[38px] flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground transition-colors group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-1"
                    >
                      <span className="flex items-center gap-1.5 min-w-0 truncate group-data-[collapsible=icon]:hidden">
                        <span>{t('managementGroup')}</span>
                        {!showManagementItems && settingsNeedsAttention && (
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 rounded-full bg-red-500 ring-2 ring-sidebar"
                          />
                        )}
                      </span>
                      {showManagementItems ? (
                        <ChevronUp className="size-4 shrink-0" />
                      ) : (
                        <ChevronDown className="size-4 shrink-0" />
                      )}
                    </button>
                    {showManagementItems && (
                      <SidebarMenu className="mt-1">
                        {managementNavItems.map((item) => {
                          const [hrefPath, hrefQuery] = item.href.split('?');
                          const isActive =
                            !hrefQuery &&
                            (pathname === hrefPath || pathname?.startsWith(hrefPath + '/'));
                          return (
                            <SidebarMenuItem key={item.href}>
                              <SidebarMenuButton
                                asChild
                                isActive={isActive}
                                tooltip={t(item.labelKey)}
                                className="min-h-[40px]"
                              >
                                <Link
                                  href={item.href}
                                  onClick={closeMobile}
                                  aria-describedby={
                                    item.href === '/settings' && settingsNeedsAttention
                                      ? settingsAttentionDescId
                                      : undefined
                                  }
                                >
                                  <span className="relative flex size-4 shrink-0 items-center justify-center">
                                    <item.icon className="size-4 shrink-0" />
                                    {item.href === '/settings' && settingsNeedsAttention && (
                                      <span
                                        data-testid="sidebar-settings-attention"
                                        aria-hidden="true"
                                        className="absolute -end-1 -top-1 h-2 w-2 rounded-full bg-red-500 ring-2 ring-sidebar"
                                      />
                                    )}
                                  </span>
                                  <span>{t(item.labelKey)}</span>
                                </Link>
                              </SidebarMenuButton>
                              {item.href === '/settings' && settingsNeedsAttention && (
                                <span id={settingsAttentionDescId} className="sr-only">
                                  Action required
                                </span>
                              )}
                            </SidebarMenuItem>
                          );
                        })}
                      </SidebarMenu>
                    )}
                  </div>
                )}
              </nav>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              data-testid="sidebar-theme-toggle"
              onClick={cycleThemeMode}
              tooltip={`${tSettings('themeTitle')}: ${themeModeLabel}`}
              className="h-auto min-h-8 py-1.5 whitespace-normal"
            >
              <ThemeModeIcon className="size-4 shrink-0" />
              <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 leading-tight group-data-[collapsible=icon]:hidden">
                <span className="min-w-0 break-words">{tSettings('themeTitle')}</span>
                <span className="ms-auto min-w-0 break-words text-end text-xs text-muted-foreground">
                  {themeModeLabel}
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  className="rounded-xl border-0 bg-sidebar-accent/60 hover:bg-sidebar-accent hover:shadow-xs data-[state=open]:bg-sidebar-accent/90 transition-all h-9 px-3 font-normal group-data-[collapsible=icon]:h-8! group-data-[collapsible=icon]:p-2! group-data-[collapsible=icon]:bg-transparent group-data-[collapsible=icon]:rounded-lg"
                  tooltip={user?.name || user?.email || t('user')}
                >
                  <UserCircle className="size-4 shrink-0 text-sidebar-primary" />
                  <span className="font-medium text-sm truncate group-data-[collapsible=icon]:hidden text-sidebar-foreground">
                    {user?.name || user?.email || t('user')}
                  </span>
                  <ChevronUp className="ms-auto size-4 shrink-0 text-muted-foreground group-data-[collapsible=icon]:hidden transition-transform duration-200 group-data-[state=open]:rotate-180" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                side={isMobile ? 'bottom' : 'top'}
                align={isMobile ? 'end' : 'start'}
                className="w-56 rounded-lg"
              >
                <DropdownMenuItem asChild className="cursor-pointer">
                  <Link href="/support" onClick={closeMobile} className="flex items-center gap-2">
                    <LifeBuoy className="size-4 shrink-0" />
                    <span>{t('support')}</span>
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid="sidebar-change-credentials-button"
                  onClick={() => {
                    closeMobile();
                    window.setTimeout(() => {
                      setCredentialsOpen(true);
                    }, 0);
                  }}
                  className="cursor-pointer flex items-center gap-2"
                >
                  <KeyRound className="size-4 shrink-0" />
                  <span>{tAuth('changePasswordAndPin')}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid="sidebar-lock-button"
                  onClick={() => {
                    closeMobile();
                    window.setTimeout(() => {
                      void lock();
                    }, 0);
                  }}
                  className="cursor-pointer flex items-center gap-2"
                >
                  <Lock className="size-4 shrink-0" />
                  <span>{tPos('lockTerminal')}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => {
                    window.setTimeout(async () => {
                      if (await confirm(t('confirmLogout'))) logout();
                    }, 0);
                  }}
                  className="cursor-pointer text-red-600 focus:text-red-600 focus:bg-red-50 dark:focus:bg-red-950/50 flex items-center gap-2"
                >
                  <LogOut className="size-4 shrink-0" />
                  <span>{t('logout')}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
      {ConfirmDialog}
      <AccountCredentialsDialog
        open={credentialsOpen}
        onOpenChange={setCredentialsOpen}
        initialHasPin={user?.has_pin}
        userId={user?.id}
      />
    </Sidebar>
  );
}
