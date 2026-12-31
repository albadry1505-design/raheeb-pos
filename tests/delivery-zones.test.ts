/**
 * Delivery zones & per-zone pricing contract tests.
 *
 * Usage: node tests/run-electron-node-test.cjs tests/delivery-zones.test.ts
 */
const Module = require('module');
const originalLoad = Module._load;
const fs = require('fs');
const os = require('os');
const path = require('path');

import { test } from 'node:test';
import assert from 'node:assert/strict';

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-delivery-zones-'));
Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') {
    return { app: { isPackaged: true, getPath: () => testDir, getVersion: () => 'test' } };
  }
  return originalLoad.apply(this, arguments as any);
};

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const {
  initTestDb,
  createApp,
  startServer,
  api,
  seedOwnerUser,
  seedCategory,
  seedProduct,
  closeDatabase,
} = require('./helpers/test-setup');
const { getJWTSecret } = require('../main/routes/auth');

function seedCashierUser(db: any): {
  userId: string;
  token: string;
  authHeader: Record<string, string>;
} {
  const userId = 'cashier-zones-1';
  const email = 'cashier-zones@test.local';
  const passwordHash = bcrypt.hashSync('testpass123', 10);
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  db.prepare(
    `INSERT OR IGNORE INTO users (id, name, email, password, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(userId, 'Cashier', email, passwordHash, 'cashier', 1, ts, ts);
  const token = jwt.sign({ userId, email, role: 'cashier' }, getJWTSecret(), { expiresIn: '1h' });
  return { userId, token, authHeader: { Authorization: `Bearer ${token}` } };
}
const { getCurrentSchemaVersion } = require('../main/db');
const { orderRoutes } = require('../main/routes/orders');
const { billRoutes } = require('../main/routes/bills');
const { settingsRoutes } = require('../main/routes/settings');
const { calculateTaxPreview } = require('../main/services/tax');
const { requireAnyPermission } = require('../main/services/authorization');
const { asyncHandler } = require('../main/middleware/async-handler');
const {
  DeliveryZoneValidationError,
  normalizeDeliveryZones,
  parseStoredDeliveryZones,
} = require('../shared/delivery-zones');

function testApp(): any {
  const app = createApp({
    '/api/orders': orderRoutes,
    '/api/bills': billRoutes,
    '/api/settings': settingsRoutes,
  });
  app.post(
    '/api/tax/preview',
    requireAnyPermission('pos.use', 'orders.create', 'kitchen.use'),
    asyncHandler(async (req: any, res: any) => {
      await calculateTaxPreview(req, res);
    }),
  );
  return app;
}

test('normalizeDeliveryZones: validates shape, uniqueness, precision, and bounds', () => {
  const normalized = normalizeDeliveryZones(
    [
      { id: ' Zone-One ', name: '  وسط   البلد ', price: '25.5', is_active: true },
      { id: 'zone-free', name: 'قريب', price: 0 },
      { id: 'zone-off', name: 'خارج الخدمة', price: 50, is_active: false },
    ],
    2,
  );
  assert.deepEqual(normalized, [
    { id: 'zone-one', name: 'وسط البلد', price: 25.5, is_active: true },
    { id: 'zone-free', name: 'قريب', price: 0, is_active: true },
    { id: 'zone-off', name: 'خارج الخدمة', price: 50, is_active: false },
  ]);

  // Rounds to currency precision (0 decimals for JPY).
  assert.equal(
    normalizeDeliveryZones([{ id: 'z1', name: 'Tokyo', price: 500.49 }], 0)[0].price,
    500,
  );

  // Malformed storage gracefully degrades to [].
  assert.deepEqual(parseStoredDeliveryZones('{not-json'), []);
  assert.deepEqual(parseStoredDeliveryZones([{ id: 'bad id', name: 'X', price: 10 }]), []);

  const invalidCases: unknown[] = [
    'not-json',
    {},
    [null],
    [{ id: 'bad id', name: 'Zone', price: 10 }],
    [{ id: 'a', name: '   ', price: 10 }],
    [{ id: 'a', name: 'x'.repeat(81), price: 10 }],
    [{ id: 'a', name: 'Zone', price: -1 }],
    [{ id: 'a', name: 'Zone', price: Number.NaN }],
    [{ id: 'a', name: 'Zone', price: Number.POSITIVE_INFINITY }],
    [
      { id: 'a', name: 'Zone 1', price: 10 },
      { id: 'a', name: 'Zone 2', price: 20 },
    ],
    [
      { id: 'a', name: 'Maadi', price: 10 },
      { id: 'b', name: '  maadi  ', price: 20 },
    ],
    Array.from({ length: 201 }, (_, i) => ({ id: `z-${i}`, name: `Zone ${i}`, price: 10 })),
  ];

  for (const invalid of invalidCases) {
    assert.throws(
      () => normalizeDeliveryZones(invalid, 2),
      DeliveryZoneValidationError,
      `expected rejection for ${JSON.stringify(invalid).slice(0, 80)}`,
    );
  }
});

test('delivery zones API: RBAC, wildcard guard, order snapshot, bill total, tax preview, and search', async () => {
  const db = initTestDb();
  const owner = seedOwnerUser(db);
  const cashier = seedCashierUser(db);
  seedCategory(db, 'cat-1', 'Burgers');
  seedProduct(db, 'prod-1', 'cat-1', 'Raheeb Burger', 100);
  db.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('currency', 'EGP', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run();
  db.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('taxes_enabled', 'false', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run();
  const openedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
  db.prepare(
    `INSERT INTO business_days (day_number, status, opened_by, opened_by_name, opened_at, opening_float_cents)
     VALUES (1, 'open', ?, 'Test Owner', ?, 0)`,
  ).run(owner.userId, openedAt);
  db.prepare(
    `INSERT INTO cash_sessions (opened_by, opened_by_name, opened_at, opening_float_cents, status)
     VALUES (?, 'Cashier', ?, 0, 'open')`,
  ).run(cashier.userId, openedAt);

  const orderColumns = (db.prepare('PRAGMA table_info(orders)').all() as Array<{ name: string }>).map(
    (c) => c.name,
  );
  assert.ok(orderColumns.includes('delivery_zone_id'), 'orders.delivery_zone_id column exists');
  assert.ok(orderColumns.includes('delivery_zone_name'), 'orders.delivery_zone_name column exists');
  assert.ok(getCurrentSchemaVersion() >= 137, 'schema version includes migration v137');

  const { baseUrl, server } = await startServer(testApp());
  try {
    // Wildcard PUT /api/settings/delivery_zones must be rejected.
    const wildcardAttempt = await api(baseUrl, '/api/settings/delivery_zones', {
      method: 'PUT',
      headers: owner.authHeader,
      body: { value: '[]' },
    });
    assert.ok(wildcardAttempt.status >= 400, 'wildcard route rejects delivery_zones writes');

    // Cashier cannot PUT delivery zones.
    const cashierWrite = await api(baseUrl, '/api/settings/delivery-zones', {
      method: 'PUT',
      headers: cashier.authHeader,
      body: { delivery_zones: [{ id: 'maadi', name: 'المعادي', price: 25, is_active: true }] },
    });
    assert.equal(cashierWrite.status, 403, 'cashier cannot modify delivery zones');

    // Owner saves delivery zones.
    const initialZones = [
      { id: 'maadi', name: 'المعادي', price: 25, is_active: true },
      { id: 'nasr-city', name: 'مدينة نصر', price: 35, is_active: true },
      { id: 'inactive-zone', name: 'منطقة متوقفة', price: 50, is_active: false },
    ];
    const saved = await api(baseUrl, '/api/settings/delivery-zones', {
      method: 'PUT',
      headers: owner.authHeader,
      body: { delivery_zones: initialZones },
    });
    assert.equal(saved.status, 200, 'owner saves delivery zones');
    assert.deepEqual(saved.data.delivery_zones, initialZones);

    // Invalid payload does not corrupt stored zones.
    const badSave = await api(baseUrl, '/api/settings/delivery-zones', {
      method: 'PUT',
      headers: owner.authHeader,
      body: { delivery_zones: [{ id: 'bad', name: 'Bad', price: -5 }] },
    });
    assert.equal(badSave.status, 400, 'invalid delivery zones payload returns 400');

    // Cashier can GET saved delivery zones.
    const cashierRead = await api(baseUrl, '/api/settings/delivery-zones', {
      method: 'GET',
      headers: cashier.authHeader,
    });
    assert.equal(cashierRead.status, 200, 'cashier can read delivery zones');
    assert.deepEqual(cashierRead.data.delivery_zones, initialZones);

    // Tax preview applies authoritative zone price (ignores tampered client delivery_charge).
    const preview = await api(baseUrl, '/api/tax/preview', {
      method: 'POST',
      headers: cashier.authHeader,
      body: {
        items: [{ product_id: 'prod-1', quantity: 1, addons: [] }],
        order_type: 'delivery',
        delivery_zone_id: 'maadi',
        delivery_charge: 0,
      },
    });
    assert.equal(preview.status, 200, 'tax preview accepts active delivery zone');
    assert.equal(preview.data.summary.delivery_charge, 25);
    assert.equal(preview.data.summary.total, 125);

    // Tax preview rejects inactive/unknown zone.
    const previewInactive = await api(baseUrl, '/api/tax/preview', {
      method: 'POST',
      headers: cashier.authHeader,
      body: {
        items: [{ product_id: 'prod-1', quantity: 1, addons: [] }],
        order_type: 'delivery',
        delivery_zone_id: 'inactive-zone',
      },
    });
    assert.equal(previewInactive.status, 400, 'tax preview rejects inactive delivery zone');

    // Order creation snapshots zone id/name and enforces authoritative zone price.
    const created = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: cashier.authHeader,
      body: {
        type: 'delivery',
        delivery_customer_name: 'أحمد علي',
        delivery_customer_phone: '01012345678',
        delivery_zone_id: 'maadi',
        delivery_charge: 1, // tampered client value must be ignored
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(created.status, 201, 'delivery order with active zone is created');
    assert.equal(created.data.order.delivery_zone_id, 'maadi');
    assert.equal(created.data.order.delivery_zone_name, 'المعادي');
    assert.equal(created.data.order.delivery_charge, 25);
    assert.equal(created.data.order.total, 125);

    // Bill inherits delivery_charge and includes it in bill.total.
    const billRes = await api(baseUrl, '/api/bills/generate', {
      method: 'POST',
      headers: owner.authHeader,
      body: { order_id: created.data.order.id },
    });
    assert.equal(billRes.status, 201, 'bill generated for delivery zone order');
    assert.equal(billRes.data.bill.delivery_charge, 25);
    assert.equal(billRes.data.bill.total, 125);

    // Unknown and inactive zones are rejected on order creation.
    for (const badZoneId of ['unknown-zone', 'inactive-zone']) {
      const badOrder = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: cashier.authHeader,
        body: {
          type: 'delivery',
          delivery_customer_name: 'أحمد علي',
          delivery_customer_phone: '01012345678',
          delivery_zone_id: badZoneId,
          items: [{ product_id: 'prod-1', quantity: 1 }],
        },
      });
      assert.equal(badOrder.status, 400, `order with ${badZoneId} is rejected`);
      assert.equal(badOrder.data.display_code, 'invalid_delivery_zone');
    }

    // Non-delivery orders ignore delivery_zone_id and keep NULL + delivery_charge = 0.
    const takeaway = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: cashier.authHeader,
      body: {
        type: 'takeaway',
        delivery_zone_id: 'maadi',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(takeaway.status, 201);
    assert.equal(takeaway.data.order.delivery_zone_id, null);
    assert.equal(takeaway.data.order.delivery_zone_name, null);
    assert.equal(takeaway.data.order.delivery_charge, 0);
    assert.equal(takeaway.data.order.total, 100);

    // Updating/disabling the zone later does not mutate historical order snapshot.
    const updatedSave = await api(baseUrl, '/api/settings/delivery-zones', {
      method: 'PUT',
      headers: owner.authHeader,
      body: {
        delivery_zones: [{ id: 'maadi', name: 'المعادي الجديدة', price: 60, is_active: false }],
      },
    });
    assert.equal(updatedSave.status, 200);
    const historicalOrder = db
      .prepare(
        'SELECT delivery_zone_id, delivery_zone_name, delivery_charge, total FROM orders WHERE id = ?',
      )
      .get(created.data.order.id) as any;
    assert.equal(historicalOrder.delivery_zone_id, 'maadi');
    assert.equal(historicalOrder.delivery_zone_name, 'المعادي');
    assert.equal(historicalOrder.delivery_charge, 25);
    assert.equal(historicalOrder.total, 125);

    // GET /api/orders?search=<zone_name> finds orders by snapshotted zone name.
    const searchRes = await api(
      baseUrl,
      `/api/orders?search=${encodeURIComponent('المعادي')}`,
      { method: 'GET', headers: cashier.authHeader },
    );
    assert.equal(searchRes.status, 200);
    assert.ok(
      searchRes.data.orders.some((o: any) => o.id === created.data.order.id),
      'order search matches delivery_zone_name',
    );
  } finally {
    server.close();
    closeDatabase();
    fs.rmSync(testDir, { recursive: true, force: true });
  }
});
