/**
 * Backend entry point for configurable delivery zones and per-zone pricing.
 */
import {
  activeDeliveryZones,
  parseStoredDeliveryZones,
  type DeliveryZone,
} from '../../shared/delivery-zones';
import { getCurrencyFractionDigits } from '../countries';
import { getSettingValue } from '../db';

export {
  DELIVERY_ZONE_ID_PATTERN,
  DeliveryZoneValidationError,
  MAX_DELIVERY_ZONES,
  MAX_DELIVERY_ZONE_ID_LENGTH,
  MAX_DELIVERY_ZONE_NAME_LENGTH,
  activeDeliveryZones,
  normalizeDeliveryZones,
  parseStoredDeliveryZones,
} from '../../shared/delivery-zones';
export type { DeliveryZone } from '../../shared/delivery-zones';

export const DELIVERY_ZONES_SETTING_KEY = 'delivery_zones';

/** Configured delivery zones for the tenant; unreadable or malformed storage reads as none. */
export function getDeliveryZones(): DeliveryZone[] {
  const currencyDecimals = getCurrencyFractionDigits(getSettingValue('currency') || 'USD');
  return parseStoredDeliveryZones(getSettingValue(DELIVERY_ZONES_SETTING_KEY), currencyDecimals);
}

export function getActiveDeliveryZones(): DeliveryZone[] {
  return activeDeliveryZones(getDeliveryZones());
}

/** Finds an active delivery zone by id (case-insensitive trimmed lookup). */
export function findActiveDeliveryZone(zoneId: string): DeliveryZone | null {
  const normalized = zoneId.trim().toLowerCase();
  if (!normalized) return null;
  return getDeliveryZones().find((zone) => zone.is_active && zone.id === normalized) ?? null;
}
