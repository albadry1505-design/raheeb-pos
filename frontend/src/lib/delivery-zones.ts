/**
 * Frontend entry point for configurable delivery zones.
 *
 * Re-exports shared contracts and validation using a relative path so test
 * harnesses that resolve `@/` without `@shared/` can load it cleanly.
 */
export {
  DELIVERY_ZONE_ID_PATTERN,
  DeliveryZoneValidationError,
  MAX_DELIVERY_ZONES,
  MAX_DELIVERY_ZONE_ID_LENGTH,
  MAX_DELIVERY_ZONE_NAME_LENGTH,
  activeDeliveryZones,
  normalizeDeliveryZones,
  parseStoredDeliveryZones,
} from '../../../shared/delivery-zones';
export type { DeliveryZone } from '../../../shared/delivery-zones';
