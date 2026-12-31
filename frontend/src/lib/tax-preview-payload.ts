import { normalizeOverridePrice } from '@/lib/cart-price';
import type { CartItem } from '@/lib/types';
import type { CartOrderType } from '@/store/cart';

export interface TaxPreviewChargeContext {
  orderType: CartOrderType;
  /** The platform text as typed; blank means the quote is a counter quote. */
  onlinePlatform: string;
  deliveryZoneId?: string | null;
  waivedChargeIds: string[];
  optedInChargeIds: string[];
}

export interface TaxPreviewDiscount {
  type: 'percentage' | 'amount';
  value: number;
}

export interface TaxPreviewRequestPayload {
  items: Array<{
    product_id: string | number;
    variant_id: string | number | null;
    quantity: number;
    addons: Array<{ price: number; quantity: number }>;
    discount_amount: number;
    price_override?: { price: number };
  }>;
  customer_id: number | string | null;
  packaging_charge: number;
  discount_type?: 'percentage' | 'amount';
  discount_value?: number;
  order_type?: CartOrderType;
  online_platform?: string;
  delivery_zone_id?: string;
  waived_charge_ids?: string[];
  opted_in_charge_ids?: string[];
}

export function buildTaxPreviewPayload(
  items: CartItem[],
  customerId: number | string | null,
  packagingCharge?: number,
  discount?: TaxPreviewDiscount | null,
  chargeContext?: TaxPreviewChargeContext,
): TaxPreviewRequestPayload {
  return {
    items: items.map((item) => ({
      product_id: item.product.id,
      // The backend refuses a preview for a product with active variants that
      // names none, so the variant travels with the line or the till cannot
      // price it. It is part of requestKey, so switching variant re-quotes.
      variant_id: item.variant?.id ?? null,
      quantity: item.quantity,
      addons: item.addons.map((a) => ({
        price: Number(a.price),
        quantity: Number(a.quantity) || 1,
      })),
      discount_amount: 0,
      ...(item.price_override
        ? { price_override: { price: normalizeOverridePrice(item.price_override.price) } }
        : {}),
    })),
    customer_id: customerId || null,
    packaging_charge: packagingCharge || 0,
    discount_type: discount?.type,
    discount_value: discount?.value,
    ...(chargeContext
      ? {
          order_type: chargeContext.orderType,
          // The backend prices an online quote from variant.online_price, so the
          // platform travels with the quote or the shown total can disagree with
          // the created order.
          online_platform:
            chargeContext.orderType === 'online' && chargeContext.onlinePlatform.trim().length > 0
              ? chargeContext.onlinePlatform
              : undefined,
          delivery_zone_id:
            chargeContext.orderType === 'delivery' && chargeContext.deliveryZoneId
              ? chargeContext.deliveryZoneId
              : undefined,
          waived_charge_ids: chargeContext.waivedChargeIds,
          opted_in_charge_ids: chargeContext.optedInChargeIds,
        }
      : {}),
  };
}
