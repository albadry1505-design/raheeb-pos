/**
 * Delivery zones contract and validation.
 *
 * Definitions live in the `delivery_zones` setting as JSON. Selected zones are
 * snapshotted onto `orders` (`delivery_zone_id`, `delivery_zone_name`, and
 * authoritative `delivery_charge`) so later price or name edits never mutate
 * historical orders.
 */
import { normalizeCurrencyDecimals } from './charges';

export interface DeliveryZone {
  id: string;
  name: string;
  price: number;
  is_active: boolean;
}

export const DELIVERY_ZONE_ID_PATTERN = /^[a-z0-9_-]+$/;
export const MAX_DELIVERY_ZONE_ID_LENGTH = 64;
export const MAX_DELIVERY_ZONES = 200;
export const MAX_DELIVERY_ZONE_NAME_LENGTH = 80;

export class DeliveryZoneValidationError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'DeliveryZoneValidationError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeZoneId(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new DeliveryZoneValidationError('Delivery zone id must be a string');
  }
  const id = raw.trim().toLowerCase();
  if (!DELIVERY_ZONE_ID_PATTERN.test(id)) {
    throw new DeliveryZoneValidationError(
      `Delivery zone id must match ${DELIVERY_ZONE_ID_PATTERN.source}`,
    );
  }
  if (id.length > MAX_DELIVERY_ZONE_ID_LENGTH) {
    throw new DeliveryZoneValidationError(
      `Delivery zone id must be at most ${MAX_DELIVERY_ZONE_ID_LENGTH} characters`,
    );
  }
  return id;
}

function normalizeZoneName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new DeliveryZoneValidationError('Delivery zone name must be a string');
  }
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name) {
    throw new DeliveryZoneValidationError('Delivery zone name is required');
  }
  if (name.length > MAX_DELIVERY_ZONE_NAME_LENGTH) {
    throw new DeliveryZoneValidationError(
      `Delivery zone name must be at most ${MAX_DELIVERY_ZONE_NAME_LENGTH} characters`,
    );
  }
  return name;
}

function normalizeZonePrice(raw: unknown, currencyDecimals: number): number {
  const numeric = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof numeric !== 'number' || !Number.isFinite(numeric)) {
    throw new DeliveryZoneValidationError('Delivery zone price must be a finite number');
  }
  if (numeric < 0) {
    throw new DeliveryZoneValidationError('Delivery zone price must be zero or greater');
  }
  const factor = Math.pow(10, normalizeCurrencyDecimals(currencyDecimals));
  const minorUnits = Math.round(numeric * factor);
  if (!Number.isSafeInteger(minorUnits)) {
    throw new DeliveryZoneValidationError(
      'Delivery zone price exceeds the supported currency precision',
    );
  }
  return minorUnits / factor;
}

/**
 * Validates an untrusted payload into delivery zone definitions. The first
 * invalid entry rejects the whole array so a partial write never lands.
 */
export function normalizeDeliveryZones(raw: unknown, currencyDecimals = 2): DeliveryZone[] {
  if (typeof raw === 'string') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new DeliveryZoneValidationError('Delivery zones must be valid JSON');
    }
    return normalizeDeliveryZones(parsed, currencyDecimals);
  }
  if (!Array.isArray(raw)) {
    throw new DeliveryZoneValidationError('Delivery zones must be an array');
  }
  if (raw.length > MAX_DELIVERY_ZONES) {
    throw new DeliveryZoneValidationError(
      `At most ${MAX_DELIVERY_ZONES} delivery zones may be configured`,
    );
  }

  const zones: DeliveryZone[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();

  for (const entry of raw) {
    if (!isRecord(entry)) {
      throw new DeliveryZoneValidationError('Each delivery zone must be an object');
    }

    const id = normalizeZoneId(entry.id);
    if (seenIds.has(id)) {
      throw new DeliveryZoneValidationError(`Duplicate delivery zone id: ${id}`);
    }
    seenIds.add(id);

    const name = normalizeZoneName(entry.name);
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) {
      throw new DeliveryZoneValidationError(`Duplicate delivery zone name: ${name}`);
    }
    seenNames.add(nameKey);

    zones.push({
      id,
      name,
      price: normalizeZonePrice(entry.price, currencyDecimals),
      is_active: entry.is_active !== false,
    });
  }

  return zones;
}

/** Reads stored delivery zone definitions, discarding malformed data as empty. */
export function parseStoredDeliveryZones(raw: unknown, currencyDecimals = 2): DeliveryZone[] {
  try {
    return normalizeDeliveryZones(raw, currencyDecimals);
  } catch {
    return [];
  }
}

export function activeDeliveryZones(zones: readonly DeliveryZone[]): DeliveryZone[] {
  return zones.filter((zone) => zone.is_active);
}
