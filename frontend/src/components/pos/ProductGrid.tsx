'use client';

import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Pin, Search, SlidersHorizontal, Star, X } from 'lucide-react';
import toast from 'react-hot-toast';
import type { Category, Product, ProductVariant } from '@/lib/types';
import { useCartStore } from '@/store/cart';
import { usePosSettingsStore, type ProductTileSize } from '@/store/pos-settings';
import { getCategoryColorClasses } from '@/lib/category-colors';
import {
  activeVariants,
  isVariantSoldOut,
  productNeedsCustomizer,
} from '@/lib/product-variants';
import { cartVariantUnitPrice } from '@/lib/cart-price';
import { useTranslations } from 'use-intl';
import { fractionalQuantityStep } from '@/lib/utils';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { resolveScannedProduct } from '@/lib/scale-barcode';
import { subscribeToQuickSearch } from '@/lib/quick-search';
import { parseQuantitySearch } from '@/lib/quantity-search';
import {
  sortCategories,
  sortProducts,
  type PosCategorySort,
  type PosItemSort,
} from '@/lib/pos-sort';
import CollapsiblePosChoices from './CollapsiblePosChoices';

const TILE_SIZE_STYLES: Record<
  ProductTileSize,
  {
    gridSidebarOpen: string;
    gridSidebarClosed: string;
    gridGap: string;
    card: string;
    title: string;
    price: string;
    cartBadge: string;
    customizerSize: number;
  }
> = {
  small: {
    gridSidebarOpen:
      'grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8',
    gridSidebarClosed:
      'grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7 xl:grid-cols-8 2xl:grid-cols-9',
    gridGap: 'gap-1.5',
    card: 'min-h-[54px] flex flex-col justify-between rounded-lg px-2 py-1.5',
    title: 'text-xs font-semibold leading-tight',
    price: 'text-[11px]',
    cartBadge: 'text-[10px] min-w-[18px] h-[18px] px-1 rounded-es-md',
    customizerSize: 12,
  },
  medium: {
    gridSidebarOpen: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6',
    gridSidebarClosed: 'grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7',
    gridGap: 'gap-2',
    card: 'min-h-[64px] flex flex-col justify-between rounded-lg px-2.5 py-1.5',
    title: 'text-xs font-semibold leading-snug',
    price: 'text-xs',
    cartBadge: 'text-[11px] min-w-5 h-5 px-1 rounded-es-lg',
    customizerSize: 13,
  },
  large: {
    gridSidebarOpen: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 xl:grid-cols-5',
    gridSidebarClosed: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6',
    gridGap: 'gap-2.5',
    card: 'min-h-[76px] flex flex-col justify-between rounded-xl px-3 py-2',
    title: 'text-sm font-semibold leading-snug',
    price: 'text-sm',
    cartBadge: 'text-xs min-w-5 h-5 px-1 rounded-es-lg',
    customizerSize: 14,
  },
};

/** The category chip shared by both category row modes. */
function CategoryChip({
  categoryName,
  categoryColor,
  isSelected,
  onSelect,
  wrap = false,
}: {
  categoryName: string;
  categoryColor: string | null;
  isSelected: boolean;
  onSelect: () => void;
  wrap?: boolean;
}) {
  const colorClasses = getCategoryColorClasses(categoryColor);
  return (
    <button
      onClick={onSelect}
      title={categoryName}
      className={`${wrap ? `${isSelected ? 'max-w-80' : 'max-w-56'} shrink-0 line-clamp-2 break-words text-start leading-tight` : 'max-w-56 truncate whitespace-nowrap'} px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
        isSelected
          ? colorClasses
            ? `${colorClasses.activeBg} ${colorClasses.activeText}`
            : 'bg-brand text-white'
          : colorClasses
            ? `${colorClasses.bg} ${colorClasses.text} border ${colorClasses.border} hover:opacity-80`
            : 'bg-card text-foreground border border-border hover:bg-muted'
      }`}
    >
      {categoryName}
    </button>
  );
}

/**
 * The category row. The cashier POS opts into the measured collapse row; the
 * Server App keeps the horizontal-scroll layout unchanged.
 */
function CategoryRow({
  className,
  collapse,
  categories,
  selectedCategory,
  setSelectedCategory,
  allLabel,
  resetKey,
}: {
  className: string;
  collapse: boolean;
  categories: Category[];
  selectedCategory: Category['id'] | null;
  setSelectedCategory: (id: Category['id'] | null) => void;
  allLabel: string;
  resetKey: string | null;
}) {
  const allChip = (
    <button
      onClick={() => setSelectedCategory(null)}
      title={collapse ? allLabel : undefined}
      className={`${collapse ? 'min-w-0 truncate ' : ''}px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
        !selectedCategory
          ? 'bg-brand text-white'
          : 'bg-card text-foreground border border-border hover:bg-muted'
      }`}
    >
      {allLabel}
    </button>
  );

  const categoryChips = categories
    .filter((cat) => cat.id != null)
    .map((cat) => ({
      key: String(cat.id),
      render: () => (
        <CategoryChip
          categoryName={cat.name}
          categoryColor={cat.color}
          isSelected={selectedCategory != null && String(selectedCategory) === String(cat.id)}
          onSelect={() => setSelectedCategory(cat.id)}
          wrap={!collapse}
        />
      ),
    }));

  if (!collapse) {
    return (
      <div
        data-testid="pos-category-row"
        className={`flex flex-nowrap gap-2 ${className} overflow-x-auto`}
      >
        {allChip}
        {categoryChips.map((chip) => (
          <div key={chip.key} className="shrink-0">
            {chip.render()}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={className}>
      <CollapsiblePosChoices
        data-testid="pos-category-row"
        ariaLabel={allLabel}
        resetKey={resetKey}
        choices={[
          { key: 'all', node: allChip },
          ...categoryChips.map((chip) => ({
            key: chip.key,
            node: chip.render(),
          })),
        ]}
        mandatoryKeys={['all', ...(selectedCategory != null ? [String(selectedCategory)] : [])]}
      />
    </div>
  );
}

function isValidProductQuantity(product: Product, quantity: number): boolean {
  if (!Number.isFinite(quantity) || quantity <= 0) return false;
  if (Number.isInteger(quantity)) return true;
  const step = fractionalQuantityStep(product);
  return step !== null && Math.abs(quantity / step - Math.round(quantity / step)) <= 1e-8;
}

const SECTION_ACCENT_BAR: Record<string, string> = {
  red: 'border-s-red-500',
  orange: 'border-s-orange-500',
  amber: 'border-s-amber-500',
  yellow: 'border-s-yellow-400',
  lime: 'border-s-lime-500',
  green: 'border-s-emerald-500',
  emerald: 'border-s-emerald-500',
  teal: 'border-s-teal-500',
  cyan: 'border-s-cyan-500',
  sky: 'border-s-sky-500',
  blue: 'border-s-blue-500',
  indigo: 'border-s-indigo-500',
  violet: 'border-s-violet-500',
  purple: 'border-s-purple-500',
  fuchsia: 'border-s-pink-500',
  pink: 'border-s-pink-500',
  rose: 'border-s-rose-500',
};

function isFeaturedProduct(product: Product): boolean {
  return Array.isArray(product.tags)
    ? product.tags.some((tag) => {
        const normalized = String(tag).trim().toLowerCase();
        return normalized === 'popular' || normalized === 'featured' || normalized === 'bestseller';
      })
    : false;
}

function getSectionAccentBar(color: string | null | undefined): string {
  return (color && SECTION_ACCENT_BAR[color]) || 'border-s-brand';
}

interface Props {
  categories: Category[];
  products: Product[];
  selectedCategory: string | null;
  setSelectedCategory: (id: string | null) => void;
  search: string;
  setSearch: (s: string) => void;
  currency: string;
  onProductClick: (product: Product, quantity: number) => void;
  /** Direct 1-tap variant selection from inline Single/Double buttons inside product cards. */
  onVariantClick?: (product: Product, variant: ProductVariant, quantity: number) => void;
  /** Opens the product customizer directly (e.g. from the sliders icon while Rush Mode 1-tap add is active). */
  onCustomizeProduct?: (product: Product, quantity: number) => void;
  /** A scanned variant goes through the cart customizer, so required add-ons and sold-out gating still apply. */
  onScannedVariant: (product: Product, variant: ProductVariant, quantity: number) => void;
  sidebarOpen?: boolean;
  /** Overrides for hosts that keep their own cart, such as the Server App's tableside draft. */
  cartQuantities?: ReadonlyMap<Product['id'], number>;
  /** Per-variant cart quantities keyed by `${productId}:${variantId}`. */
  variantCartQuantities?: ReadonlyMap<string, number>;
  onScaledProduct: (product: Product, quantity: number) => void;
  formatPrice?: (amount: number) => string;
  showImages?: boolean;
  gridClassName?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  /** Cashier-POS opt-in: measured collapsed category row with a toggle. */
  collapseCategories?: boolean;
  /** Cashier-POS opt-in: hide horizontal category chips on md+ when sidebar owns categories. */
  hideCategoriesOnDesktop?: boolean;
  /** Group products into color-coded category sections when viewing All without search. */
  groupedByCategory?: boolean;
  /** Quote variant online platform prices on inline buttons when online platform is active. */
  onlinePlatformSelected?: boolean;
  categorySort?: PosCategorySort;
  itemSort?: PosItemSort;
}

interface ProductCardProps {
  product: Product;
  inCartQty: number;
  variantCartQuantities: ReadonlyMap<string, number>;
  disabled: boolean;
  tileStyle: (typeof TILE_SIZE_STYLES)[ProductTileSize];
  isPinned: boolean;
  onlinePlatformSelected: boolean;
  onSelect: (product: Product) => void;
  onSelectVariant?: (product: Product, variant: ProductVariant) => void;
  onCustomize?: (product: Product) => void;
  onTogglePin: (productId: string) => void;
  formatPrice: (amount: number) => string;
  labels: {
    outOfStock: string;
    lowStock: string;
    customisable: string;
    pinProduct: string;
    unpinProduct: string;
    mostPopular: string;
    fromPrice: (price: string) => string;
  };
}

const ProductCard = memo(function ProductCard({
  product,
  inCartQty,
  variantCartQuantities,
  disabled,
  tileStyle,
  isPinned,
  onlinePlatformSelected,
  onSelect,
  onSelectVariant,
  onCustomize,
  onTogglePin,
  formatPrice,
  labels,
}: ProductCardProps) {
  const needsCustomizer = productNeedsCustomizer(product);
  const variants = activeVariants(product.variants);
  const hasInlineVariants = Boolean(onSelectVariant) && variants.length >= 1 && variants.length <= 3;
  const hasMoreThanThreeVariants = variants.length > 3;
  const isFeatured = isFeaturedProduct(product);
  const isOutOfStock = !!product.track_inventory && product.stock_quantity <= 0;
  const isLowStock =
    !!product.track_inventory &&
    !isOutOfStock &&
    product.stock_quantity <= (product.low_stock_threshold || 0);
  const showCustomizerButton = Boolean(onCustomize) && needsCustomizer;

  if (hasInlineVariants) {
    return (
      <div
        data-testid="pos-product-card"
        className={`group relative flex min-w-0 flex-col justify-between rounded-xl border p-2.5 transition-all min-h-[96px] ${
          isFeatured
            ? 'border-brand/60 bg-brand/[0.04] dark:bg-brand/[0.07] shadow-xs'
            : 'border-border bg-card hover:border-brand/40'
        }`}
      >
        <div className="flex items-start justify-between gap-1.5 min-w-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 flex-wrap">
              <h3 className="text-sm font-bold text-foreground leading-snug line-clamp-2">
                {product.name}
              </h3>
              {isFeatured && (
                <Star
                  size={13}
                  className="shrink-0 text-amber-500 fill-amber-500"
                  aria-hidden="true"
                />
              )}
            </div>
            {(isFeatured || isOutOfStock || isLowStock) && (
              <div className="mt-0.5 flex items-center gap-1 flex-wrap">
                {isFeatured && (
                  <span className="inline-flex items-center rounded bg-brand/15 px-1.5 py-0.5 text-[10px] font-bold text-brand leading-none">
                    {labels.mostPopular}
                  </span>
                )}
                {isOutOfStock ? (
                  <span className="bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-[10px] font-bold px-1.5 py-0.5 rounded border border-red-200 dark:border-red-800/40 leading-none">
                    {labels.outOfStock}
                  </span>
                ) : isLowStock ? (
                  <span className="bg-orange-100 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 text-[10px] font-bold px-1.5 py-0.5 rounded border border-orange-200 dark:border-orange-800/40 leading-none">
                    {labels.lowStock}
                  </span>
                ) : null}
              </div>
            )}
          </div>
          {showCustomizerButton && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onCustomize?.(product)}
              className="shrink-0 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-brand active:scale-95 transition-colors cursor-pointer touch-manipulation disabled:opacity-50"
              title={labels.customisable}
              aria-label={labels.customisable}
            >
              <SlidersHorizontal size={15} />
            </button>
          )}
        </div>

        <div
          className={`mt-2.5 grid gap-1.5 ${
            variants.length === 1
              ? 'grid-cols-1'
              : variants.length === 2
                ? 'grid-cols-2'
                : 'grid-cols-2 sm:grid-cols-3'
          }`}
        >
          {variants.map((variant) => {
            const soldOut = isVariantSoldOut(variant);
            const variantPrice = cartVariantUnitPrice({ variant, product }, onlinePlatformSelected);
            const vQty = variantCartQuantities.get(`${product.id}:${variant.id}`) ?? 0;
            return (
              <button
                key={variant.id}
                type="button"
                data-testid="pos-variant-pill"
                disabled={disabled || soldOut}
                onClick={() => onSelectVariant?.(product, variant)}
                className={`relative min-w-0 min-h-[48px] rounded-lg border px-1.5 py-1.5 text-center transition-all cursor-pointer touch-manipulation active:scale-[0.97] disabled:opacity-45 disabled:cursor-not-allowed flex flex-col items-center justify-center gap-0.5 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                  vQty > 0
                    ? 'border-brand bg-brand/15 text-foreground'
                    : 'border-border bg-muted/40 dark:bg-zinc-800/70 text-foreground hover:border-brand/70 hover:bg-brand/10'
                }`}
                title={soldOut ? labels.outOfStock : `${product.name} - ${variant.name}`}
              >
                <span className="max-w-full truncate text-[11px] leading-tight text-muted-foreground dark:text-zinc-300 font-semibold">
                  {variant.name}
                </span>
                <span className="max-w-full text-xs leading-tight text-brand font-extrabold whitespace-nowrap">
                  {formatPrice(variantPrice)}
                </span>
                {vQty > 0 && (
                  <span className="absolute -top-1.5 -end-1.5 min-w-[19px] h-[19px] px-1 rounded-full bg-brand text-white text-[10px] font-bold flex items-center justify-center shadow-xs tabular-nums">
                    {vQty}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const displayPrice = hasMoreThanThreeVariants
    ? labels.fromPrice(
        formatPrice(
          Math.min(
            ...variants.map((v) => cartVariantUnitPrice({ variant: v, product }, onlinePlatformSelected)),
          ),
        ),
      )
    : formatPrice(Number(product.price));

  return (
    <div className="group relative flex">
      <button
        data-testid="pos-product-card"
        type="button"
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          onSelect(product);
        }}
        className={`${tileStyle.card} w-full border transition-all text-start relative cursor-pointer overflow-hidden touch-manipulation active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50 disabled:cursor-not-allowed ${
          isFeatured
            ? 'border-brand/60 bg-brand/[0.04] dark:bg-brand/[0.07]'
            : 'bg-card border-border hover:border-brand/50 active:border-brand active:bg-muted/40 hover:shadow-sm'
        }`}
      >
        {inCartQty > 0 && (
          <span
            className={`absolute top-0 end-0 bg-brand text-white ${tileStyle.cartBadge} flex items-center justify-center font-bold z-10 tabular-nums`}
          >
            {inCartQty}
          </span>
        )}

        <div className="flex items-center gap-1 min-w-0">
          <h3
            className={`text-foreground ${tileStyle.title} line-clamp-2 ${
              showCustomizerButton ? 'pe-7' : inCartQty > 0 && isPinned ? 'pe-10' : inCartQty > 0 || isPinned ? 'pe-5' : ''
            }`}
          >
            {product.name}
          </h3>
          {isFeatured && (
            <Star
              size={12}
              className="shrink-0 text-amber-500 fill-amber-500"
              aria-hidden="true"
            />
          )}
        </div>

        <div className="flex items-center justify-between gap-1 w-full mt-1">
          <p className={`text-brand font-bold tabular-nums leading-none ${tileStyle.price}`}>
            {displayPrice}
          </p>
          {(isOutOfStock || isLowStock) && (
            <div className="flex items-center gap-1 shrink-0">
              {isOutOfStock ? (
                <span className="bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-[9px] font-bold px-1.5 py-0.5 rounded border border-red-200 dark:border-red-800/40 leading-none pointer-events-none">
                  {labels.outOfStock}
                </span>
              ) : isLowStock ? (
                <span className="bg-orange-100 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 text-[9px] font-bold px-1.5 py-0.5 rounded border border-orange-200 dark:border-orange-800/40 leading-none pointer-events-none">
                  {labels.lowStock}
                </span>
              ) : null}
            </div>
          )}
        </div>
      </button>

      {showCustomizerButton && (
        <button
          type="button"
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            onCustomize?.(product);
          }}
          className="absolute bottom-1.5 end-1.5 z-20 inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-brand transition-colors cursor-pointer touch-manipulation disabled:opacity-50"
          title={labels.customisable}
          aria-label={labels.customisable}
        >
          <SlidersHorizontal size={tileStyle.customizerSize} />
        </button>
      )}

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onTogglePin(String(product.id));
        }}
        title={isPinned ? labels.unpinProduct : labels.pinProduct}
        aria-label={isPinned ? labels.unpinProduct : labels.pinProduct}
        aria-pressed={isPinned}
        className={`absolute top-1 ${inCartQty > 0 ? 'end-5' : 'end-1'} z-20 hidden sm:flex h-5 w-5 items-center justify-center rounded-full border transition-opacity ${
          isPinned
            ? 'border-amber-400 bg-amber-50 text-amber-600 opacity-100 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-400'
            : 'border-border/80 bg-card/90 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-foreground'
        }`}
      >
        <Pin size={10} className={isPinned ? 'fill-current' : ''} />
      </button>
    </div>
  );
});

export default function ProductGrid({
  categories,
  products,
  selectedCategory,
  setSelectedCategory,
  search,
  setSearch,
  onProductClick,
  onVariantClick,
  onCustomizeProduct,
  onScannedVariant,
  sidebarOpen = true,
  cartQuantities: cartQuantitiesOverride,
  variantCartQuantities: variantCartQuantitiesOverride,
  onScaledProduct,
  formatPrice,
  gridClassName,
  searchPlaceholder,
  disabled = false,
  collapseCategories = false,
  hideCategoriesOnDesktop = false,
  groupedByCategory = false,
  onlinePlatformSelected = false,
  categorySort = 'saved',
  itemSort = 'saved',
}: Props) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const cart = useCartStore();
  const {
    productTileSize: productTileSizeSetting,
    pinnedProductIds = [],
    togglePinnedProduct = () => {},
  } = usePosSettingsStore();
  const tileStyle =
    productTileSizeSetting === 'medium' || productTileSizeSetting === 'large'
      ? TILE_SIZE_STYLES[productTileSizeSetting]
      : TILE_SIZE_STYLES.small;
  const t = useTranslations('pos');
  const tCommon = useTranslations('common');
  const validateSelectionQuantity = (product: Product, quantity: number) => {
    if (isValidProductQuantity(product, quantity)) return true;
    toast.error(t('orderQuantityInvalid'));
    return false;
  };
  const tenantFmt = useFormatCurrency();
  const fmt = formatPrice ?? tenantFmt;
  useEffect(() => {
    const focusSearchInput = () => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    return subscribeToQuickSearch(focusSearchInput);
  }, []);
  const cartStoreQuantities = useMemo(() => {
    const quantities = new Map<Product['id'], number>();
    for (const item of cart.items) {
      quantities.set(item.product.id, (quantities.get(item.product.id) || 0) + item.quantity);
    }
    return quantities;
  }, [cart.items]);
  const cartQuantities = cartQuantitiesOverride ?? cartStoreQuantities;

  const cartStoreVariantQuantities = useMemo(() => {
    const quantities = new Map<string, number>();
    for (const item of cart.items) {
      if (!item.variant?.id) continue;
      const key = `${item.product.id}:${item.variant.id}`;
      quantities.set(key, (quantities.get(key) || 0) + item.quantity);
    }
    return quantities;
  }, [cart.items]);
  const variantCartQuantities = variantCartQuantitiesOverride ?? cartStoreVariantQuantities;

  const parsedSearch = useMemo(() => parseQuantitySearch(search), [search]);
  const activeQuery = parsedSearch ? parsedSearch.query : search;

  const categoryById = useMemo(
    () => new Map(categories.map((cat) => [String(cat.id), cat])),
    [categories],
  );
  const rootCategories = useMemo(
    () => categories.filter((cat) => cat.is_active !== false && !cat.parent_id),
    [categories],
  );
  const sortedCategories = useMemo(
    () => sortCategories(rootCategories, categorySort),
    [rootCategories, categorySort],
  );
  const selectedCategoryObj = selectedCategory ? categoryById.get(String(selectedCategory)) : null;
  const activeRootId = selectedCategoryObj
    ? selectedCategoryObj.parent_id && categoryById.has(String(selectedCategoryObj.parent_id))
      ? String(selectedCategoryObj.parent_id)
      : String(selectedCategoryObj.id)
    : selectedCategory;
  const activeSubcategoryId =
    selectedCategoryObj?.parent_id && categoryById.has(String(selectedCategoryObj.parent_id))
      ? String(selectedCategoryObj.id)
      : null;

  const activeSubcategories = useMemo(() => {
    if (!activeRootId) return [];
    const children = categories.filter(
      (cat) => cat.is_active !== false && String(cat.parent_id) === String(activeRootId),
    );
    return sortCategories(children, categorySort);
  }, [categories, activeRootId, categorySort]);

  const filterCategoryId = selectedCategory ? activeSubcategoryId || String(activeRootId) : null;

  const sortedProducts = useMemo(() => sortProducts(products, itemSort), [products, itemSort]);

  const pinnedIdSet = useMemo(() => new Set(pinnedProductIds), [pinnedProductIds]);
  const pinnedProducts = useMemo(() => {
    if (pinnedProductIds.length === 0) return [];
    const byId = new Map(products.map((p) => [String(p.id), p]));
    const resolved: Product[] = [];
    for (const id of pinnedProductIds) {
      const found = byId.get(id);
      if (found) resolved.push(found);
    }
    return resolved;
  }, [pinnedProductIds, products]);

  const parsedQty = parsedSearch?.quantity ?? 1;
  const handleCardSelect = useCallback(
    (product: Product) => {
      if (!isValidProductQuantity(product, parsedQty)) {
        toast.error(t('orderQuantityInvalid'));
        return;
      }
      onProductClick(product, parsedQty);
    },
    [onProductClick, parsedQty, t],
  );
  const handleCardVariantSelect = useMemo(
    () =>
      onVariantClick
        ? (product: Product, variant: ProductVariant) => {
            if (!isValidProductQuantity(product, parsedQty)) {
              toast.error(t('orderQuantityInvalid'));
              return;
            }
            onVariantClick(product, variant, parsedQty);
          }
        : undefined,
    [onVariantClick, parsedQty, t],
  );
  const handleCardCustomize = useMemo(
    () =>
      onCustomizeProduct
        ? (product: Product) => {
            if (!isValidProductQuantity(product, parsedQty)) {
              toast.error(t('orderQuantityInvalid'));
              return;
            }
            onCustomizeProduct(product, parsedQty);
          }
        : undefined,
    [onCustomizeProduct, parsedQty, t],
  );
  const cardLabels = useMemo(
    () => ({
      outOfStock: t('outOfStock'),
      lowStock: t('lowStock'),
      customisable: t('customisable'),
      pinProduct: t('pinProduct'),
      unpinProduct: t('unpinProduct'),
      mostPopular: t('mostPopular'),
      fromPrice: (price: string) => t('fromPrice', { price }),
    }),
    [t],
  );

  const filtered = useMemo(
    () =>
      sortedProducts.filter((p) => {
        const matchCat =
          filterCategoryId === null ||
          (p.category_id != null && String(p.category_id) === filterCategoryId);
        const matchSearch =
          !activeQuery || p.name.toLowerCase().includes(activeQuery.toLowerCase());
        return matchCat && matchSearch;
      }),
    [sortedProducts, filterCategoryId, activeQuery],
  );

  const showGroupedSections = groupedByCategory && !filterCategoryId && !activeQuery;

  const groupedSections = useMemo(() => {
    if (!showGroupedSections) return [];
    const resolveRootId = (catId: string | null | undefined): string | null => {
      if (catId == null) return null;
      const cat = categoryById.get(String(catId));
      if (!cat) return null;
      if (cat.parent_id && categoryById.has(String(cat.parent_id))) {
        return String(cat.parent_id);
      }
      return String(cat.id);
    };

    const buckets = new Map<string, Product[]>();
    const uncategorized: Product[] = [];

    for (const product of filtered) {
      const rootId = resolveRootId(product.category_id);
      if (rootId) {
        const list = buckets.get(rootId) ?? [];
        list.push(product);
        buckets.set(rootId, list);
      } else {
        uncategorized.push(product);
      }
    }

    const sortFeaturedFirst = (list: Product[]) =>
      [...list].sort((a, b) => Number(isFeaturedProduct(b)) - Number(isFeaturedProduct(a)));

    const sections: Array<{
      id: string;
      name: string;
      color: string | null;
      products: Product[];
      hasVariants: boolean;
    }> = [];

    for (const cat of sortedCategories) {
      const list = buckets.get(String(cat.id)) ?? [];
      if (list.length === 0) continue;
      const sorted = sortFeaturedFirst(list);
      sections.push({
        id: String(cat.id),
        name: cat.name,
        color: cat.color,
        products: sorted,
        hasVariants: sorted.some((p) => activeVariants(p.variants).length > 0),
      });
    }

    if (uncategorized.length > 0) {
      const sorted = sortFeaturedFirst(uncategorized);
      sections.push({
        id: '__uncategorized__',
        name: t('uncategorized'),
        color: null,
        products: sorted,
        hasVariants: sorted.some((p) => activeVariants(p.variants).length > 0),
      });
    }

    return sections;
  }, [showGroupedSections, categoryById, filtered, sortedCategories, t]);

  const filteredHasVariants = useMemo(
    () => filtered.some((p) => activeVariants(p.variants).length > 0),
    [filtered],
  );

  return (
    <div
      data-testid="pos-product-grid"
      className="flex-1 flex flex-col min-w-0 h-full overflow-hidden"
    >
      <div className="shrink-0 mb-3">
        <div className={`relative ${hideCategoriesOnDesktop ? 'mb-2 md:mb-0' : 'mb-2'}`}>
          <Search
            size={16}
            className="absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
          />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.nativeEvent?.isComposing ||
                (e as { isComposing?: boolean }).isComposing ||
                e.keyCode === 229
              ) {
                return;
              }
              if (e.key === 'Escape' && search) {
                e.stopPropagation?.();
                setSearch('');
                return;
              }
              if (e.key !== 'Enter' || disabled) return;
              // Typed or pasted barcode, or multiplier search (e.g. 3*latte)
              const trimmed = search.trim();
              if (!trimmed) return;
              const rawMatch = resolveScannedProduct(trimmed, products);
              const parsedQty = rawMatch ? null : parseQuantitySearch(trimmed);
              const targetCode = parsedQty ? parsedQty.query : trimmed;
              if (!targetCode) return;
              const quantityToAdd = parsedQty ? parsedQty.quantity : 1;
              const match = rawMatch ?? resolveScannedProduct(targetCode, products);
              if (match) {
                if (match.scaleBarcode) {
                  const matchedQuantity = match.quantity * quantityToAdd;
                  if (!validateSelectionQuantity(match.product, matchedQuantity)) return;
                  onScaledProduct(match.product, matchedQuantity);
                } else if (match.variant) {
                  if (!validateSelectionQuantity(match.product, quantityToAdd)) return;
                  onScannedVariant(match.product, match.variant, quantityToAdd);
                } else {
                  if (!validateSelectionQuantity(match.product, quantityToAdd)) return;
                  onProductClick(match.product, quantityToAdd);
                }
                setSearch('');
                return;
              }

              const matchedProduct =
                filtered.find((p) => p.name.toLowerCase() === targetCode.toLowerCase()) ||
                (filtered.length === 1 ? filtered[0] : null);

              if (matchedProduct) {
                if (!validateSelectionQuantity(matchedProduct, quantityToAdd)) return;
                onProductClick(matchedProduct, quantityToAdd);
                setSearch('');
              }
            }}
            placeholder={searchPlaceholder ?? `${t('searchProducts')} [/]`}
            data-testid="pos-product-search"
            className="w-full ps-9 pe-9 py-2 bg-card border border-border rounded-xl focus:border-brand outline-none transition-colors text-sm"
          />
          {search ? (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                searchInputRef.current?.focus();
              }}
              aria-label={tCommon('clear')}
              data-testid="pos-product-search-clear"
              className="absolute end-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <X size={14} />
            </button>
          ) : (
            <kbd className="hidden sm:inline-flex absolute end-3 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded border border-border bg-muted text-[10px] font-mono text-muted-foreground pointer-events-none">
              /
            </kbd>
          )}
        </div>
        <div className={hideCategoriesOnDesktop ? 'md:hidden' : undefined}>
          <CategoryRow
            className="pb-1"
            collapse={collapseCategories}
            categories={sortedCategories}
            selectedCategory={activeRootId}
            setSelectedCategory={setSelectedCategory}
            allLabel={t('allCategories')}
            resetKey={
              collapseCategories
                ? cart.customer?.id == null
                  ? null
                  : String(cart.customer.id)
                : null
            }
          />
        </div>
        {activeSubcategories.length > 0 && (
          <div
            data-testid="pos-subcategory-row"
            className="mt-1.5 flex flex-nowrap gap-2 overflow-x-auto pb-1"
          >
            {activeSubcategories.map((sub) => (
              <CategoryChip
                key={sub.id}
                categoryName={sub.name}
                categoryColor={sub.color}
                isSelected={activeSubcategoryId === String(sub.id)}
                wrap
                onSelect={() =>
                  setSelectedCategory(
                    activeSubcategoryId === String(sub.id) ? activeRootId : String(sub.id),
                  )
                }
              />
            ))}
          </div>
        )}
      </div>

      {/* Pinned Quick-Access Bar for peak-hour best sellers */}
      {!activeQuery && pinnedProducts.length > 0 && (
        <div
          data-testid="pos-pinned-bar"
          className="shrink-0 mb-2 flex items-center gap-1.5 overflow-x-auto pb-1"
        >
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-100 px-2 py-1 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
            <Pin size={11} className="fill-current" />
            <span>{t('quickAccessPinned')}</span>
          </span>
          {pinnedProducts.map((product) => {
            const inCartQty = cartQuantities.get(product.id) || 0;
            return (
              <button
                key={`pinned-${product.id}`}
                type="button"
                disabled={disabled}
                onClick={() => handleCardSelect(product)}
                className="touch-target shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-amber-300/70 bg-amber-50/70 px-2.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:border-brand hover:bg-amber-100/70 active:scale-[0.98] dark:border-amber-800/60 dark:bg-amber-950/30 dark:hover:bg-amber-950/60 disabled:opacity-50"
              >
                <span className="max-w-36 truncate">{product.name}</span>
                <span className="text-[11px] font-bold text-brand tabular-nums">
                  {fmt(Number(product.price))}
                </span>
                {inCartQty > 0 && (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold text-white tabular-nums">
                    {inCartQty}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* min-h-0 overrides the content-based automatic minimum size, so a long
          catalog scrolls inside the grid instead of growing past the viewport. */}
      <div
        data-testid="pos-catalog-scroll"
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden pb-20 md:pb-8 pe-0.5"
      >
        {showGroupedSections ? (
          <div className="flex flex-col gap-5">
            {groupedSections.map((section) => (
              <section key={section.id} data-testid={`pos-section-${section.id}`}>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <h2
                    className={`border-s-4 ps-2.5 text-sm font-bold text-foreground leading-none ${getSectionAccentBar(section.color)}`}
                  >
                    {section.name}
                  </h2>
                  <span className="text-[11px] font-semibold text-muted-foreground tabular-nums">
                    {section.products.length}
                  </span>
                </div>
                <div
                  className={
                    section.hasVariants
                      ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5'
                      : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2'
                  }
                >
                  {section.products.map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      inCartQty={cartQuantities.get(product.id) || 0}
                      variantCartQuantities={variantCartQuantities}
                      disabled={disabled}
                      tileStyle={tileStyle}
                      isPinned={pinnedIdSet.has(String(product.id))}
                      onlinePlatformSelected={onlinePlatformSelected}
                      onSelect={handleCardSelect}
                      onSelectVariant={handleCardVariantSelect}
                      onCustomize={handleCardCustomize}
                      onTogglePin={togglePinnedProduct}
                      formatPrice={fmt}
                      labels={cardLabels}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div
            className={`grid ${
              gridClassName
                ? `${tileStyle.gridGap} ${gridClassName}`
                : filteredHasVariants
                  ? 'gap-2.5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                  : `${tileStyle.gridGap} ${sidebarOpen ? tileStyle.gridSidebarOpen : tileStyle.gridSidebarClosed}`
            }`}
          >
            {filtered.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                inCartQty={cartQuantities.get(product.id) || 0}
                variantCartQuantities={variantCartQuantities}
                disabled={disabled}
                tileStyle={tileStyle}
                isPinned={pinnedIdSet.has(String(product.id))}
                onlinePlatformSelected={onlinePlatformSelected}
                onSelect={handleCardSelect}
                onSelectVariant={handleCardVariantSelect}
                onCustomize={handleCardCustomize}
                onTogglePin={togglePinnedProduct}
                formatPrice={fmt}
                labels={cardLabels}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
