// Mandatory delivery customer name contract:
// - DB schema (fresh + upgrade migration v135) adds orders.delivery_customer_name
// - POST /api/orders requires a non-empty delivery_customer_name for delivery orders
// - Non-delivery orders ignore delivery_customer_name and store NULL
// - Cloud sync outbox redacts delivery_customer_name
// - Delivery slip, bill, and KOT builders resolve delivery_customer_name
// - POS cart store, fingerprint, CartPanel, and OrderDetailsDrawer wire and enforce the required input

const Module = require('module');
const originalLoad = Module._load;
const fs = require('fs');
const os = require('os');
const path = require('path');

import { test } from 'node:test';
import assert from 'node:assert/strict';

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-delivery-customer-name-'));
Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') {
    return { app: { isPackaged: true, getPath: () => testDir, getVersion: () => 'test' } };
  }
  return originalLoad.apply(this, arguments as any);
};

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
const { orderRoutes } = require('../main/routes/orders');
const { buildDeliverySlipPrintData } = require('../main/printers/document-delivery-slip');
const { buildKotPrintData } = require('../main/printers/document-kot');
const { cloudSync } = require('../main/services/cloud-sync');

function testApp(): any {
  return createApp({ '/api/orders': orderRoutes });
}

async function waitForOutboxRow(db: any, timeoutMs = 5000): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const row = db
      .prepare(
        "SELECT payload FROM cloud_sync_outbox WHERE entity_type = 'order' ORDER BY created_at DESC LIMIT 1",
      )
      .get();
    if (row) return row;
    if (Date.now() > deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test('delivery customer name: required on delivery orders, persisted trimmed, and validated at boundary', async () => {
  const db = initTestDb();
  const owner = seedOwnerUser(db);
  seedCategory(db, 'cat-1', 'Burgers');
  seedProduct(db, 'prod-1', 'cat-1', 'Raheeb Burger', 120);
  const { baseUrl, server } = await startServer(testApp());
  const beforeCount = db.prepare('SELECT COUNT(*) AS c FROM orders').get().c;

  try {
    // 1. Missing name is rejected with 400 + delivery_customer_name_required
    const missing = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_address: 'شارع التحرير',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(missing.status, 400, 'delivery order without customer name is rejected');
    assert.equal(missing.data.display_code, 'delivery_customer_name_required');

    // 2. Whitespace-only name is rejected
    const blank = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_customer_name: '   ',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(blank.status, 400, 'whitespace-only delivery customer name is rejected');
    assert.equal(blank.data.display_code, 'delivery_customer_name_required');

    // 3. Non-string name is rejected
    const wrongType = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_customer_name: 12345,
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(wrongType.status, 400, 'non-string delivery customer name is rejected');
    assert.equal(wrongType.data.display_code, 'invalid_delivery_customer_name');

    // 4. Over-long name (>100 chars) is rejected
    const tooLong = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_customer_name: 'م'.repeat(101),
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(tooLong.status, 400, 'over-long delivery customer name is rejected');
    assert.equal(tooLong.data.display_code, 'delivery_customer_name_too_long');

    assert.equal(
      db.prepare('SELECT COUNT(*) AS c FROM orders').get().c,
      0,
      'no rejected delivery order was persisted',
    );

    // 5. Valid delivery customer name is trimmed and persisted
    const valid = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_customer_name: '  أحمد محمود  ',
        delivery_customer_phone: '  01012345678  ',
        delivery_address: 'المعادي - شارع 9',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(valid.status, 201, 'valid delivery order is accepted');
    assert.equal(valid.data.order.delivery_customer_name, 'أحمد محمود');
    assert.equal(valid.data.order.delivery_customer_phone, '01012345678');
    assert.equal(
      db.prepare('SELECT delivery_customer_name FROM orders WHERE id = ?').get(valid.data.order.id)
        .delivery_customer_name,
      'أحمد محمود',
      'trimmed delivery_customer_name is stored in SQLite',
    );
    assert.equal(
      db.prepare('SELECT delivery_customer_phone FROM orders WHERE id = ?').get(valid.data.order.id)
        .delivery_customer_phone,
      '01012345678',
      'trimmed delivery_customer_phone is stored in SQLite',
    );

    // 6. Explicit blank name is still rejected even when customer_id is linked
    db.prepare(
      `INSERT INTO customers (id, name, phone, country_code, created_at, updated_at)
       VALUES ('cust-del-1', 'سارة علي', '01012345678', '+20', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    ).run();
    const blankWithCustomer = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        customer_id: 'cust-del-1',
        delivery_customer_name: '   ',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(
      blankWithCustomer.status,
      400,
      'explicit blank delivery_customer_name is rejected even with customer_id',
    );

    // 7. Linked customer fallback works when delivery_customer_name is omitted (legacy API callers)
    const fallbackWithCustomer = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        customer_id: 'cust-del-1',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(fallbackWithCustomer.status, 201, 'linked customer name satisfies fallback');
    assert.equal(fallbackWithCustomer.data.order.delivery_customer_name, 'سارة علي');
    assert.equal(fallbackWithCustomer.data.order.delivery_customer_phone, '+20 01012345678');

    // 7b. Missing/blank/invalid/too-long delivery_customer_phone is rejected on both private and external delivery
    const missingPhonePrivate = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_mode: 'private',
        delivery_customer_name: 'عميل بدون هاتف',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(missingPhonePrivate.status, 400);
    assert.equal(missingPhonePrivate.data.display_code, 'delivery_customer_phone_required');

    const missingPhoneExternal = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_mode: 'external',
        delivery_customer_name: 'عميل خارجي بدون هاتف',
        delivery_courier_name: 'مندوب',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(missingPhoneExternal.status, 400);
    assert.equal(missingPhoneExternal.data.display_code, 'delivery_customer_phone_required');

    const blankPhone = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        customer_id: 'cust-del-1',
        delivery_customer_name: 'سارة علي',
        delivery_customer_phone: '   ',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(blankPhone.status, 400);
    assert.equal(blankPhone.data.display_code, 'delivery_customer_phone_required');

    const wrongTypePhone = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_customer_name: 'عميل',
        delivery_customer_phone: 1012345678,
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(wrongTypePhone.status, 400);
    assert.equal(wrongTypePhone.data.display_code, 'invalid_delivery_customer_phone');

    const tooLongPhone = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_customer_name: 'عميل',
        delivery_customer_phone: '1'.repeat(31),
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(tooLongPhone.status, 400);
    assert.equal(tooLongPhone.data.display_code, 'delivery_customer_phone_too_long');

    // 8. Non-delivery orders do not require it and always store NULL
    for (const type of ['dine_in', 'takeaway', 'online'] as const) {
      const nonDelivery = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: owner.authHeader,
        body: {
          type,
          delivery_customer_name: 'Should Not Store',
          delivery_customer_phone: '01099999999',
          items: [{ product_id: 'prod-1', quantity: 1 }],
        },
      });
      assert.equal(nonDelivery.status, 201, `${type} order succeeds without delivery name`);
      assert.equal(
        db
          .prepare('SELECT delivery_customer_name FROM orders WHERE id = ?')
          .get(nonDelivery.data.order.id).delivery_customer_name,
        null,
        `${type} order stores NULL for delivery_customer_name`,
      );
      assert.equal(
        db
          .prepare('SELECT delivery_customer_phone FROM orders WHERE id = ?')
          .get(nonDelivery.data.order.id).delivery_customer_phone,
        null,
        `${type} order stores NULL for delivery_customer_phone`,
      );
    }
  } finally {
    server.close();
    closeDatabase();
  }
});

test('delivery mode and courier: private vs external validation, DB storage, and supervisor review queries', async () => {
  const db = initTestDb();
  const owner = seedOwnerUser(db);
  seedCategory(db, 'cat-1', 'Burgers');
  seedProduct(db, 'prod-1', 'cat-1', 'Raheeb Burger', 120);
  const { baseUrl, server } = await startServer(testApp());
  const beforeCount = db.prepare('SELECT COUNT(*) AS c FROM orders').get().c;

  try {
    // 1. Invalid delivery_mode is rejected
    const invalidMode = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_mode: 'drone',
        delivery_customer_name: 'عميل 1',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(invalidMode.status, 400, 'invalid delivery_mode is rejected');
    assert.equal(invalidMode.data.display_code, 'invalid_delivery_mode');

    // 2. External delivery without courier name is rejected
    const missingCourier = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_mode: 'external',
        delivery_customer_name: 'عميل خارجي',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(missingCourier.status, 400, 'external delivery without courier name is rejected');
    assert.equal(missingCourier.data.display_code, 'delivery_courier_name_required');

    // 3. External delivery with blank courier name is rejected
    const blankCourier = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_mode: 'external',
        delivery_customer_name: 'عميل خارجي',
        delivery_courier_name: '   ',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(blankCourier.status, 400, 'whitespace-only courier name is rejected');
    assert.equal(blankCourier.data.display_code, 'delivery_courier_name_required');

    // 4. Non-string or over-long courier name is rejected
    const nonStringCourier = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_mode: 'external',
        delivery_customer_name: 'عميل خارجي',
        delivery_courier_name: 99,
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(nonStringCourier.status, 400);
    assert.equal(nonStringCourier.data.display_code, 'invalid_delivery_courier_name');

    const tooLongCourier = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_mode: 'external',
        delivery_customer_name: 'عميل خارجي',
        delivery_courier_name: 'م'.repeat(101),
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(tooLongCourier.status, 400);
    assert.equal(tooLongCourier.data.display_code, 'delivery_courier_name_too_long');

    assert.equal(
      db.prepare('SELECT COUNT(*) AS c FROM orders').get().c,
      beforeCount,
      'no rejected order was persisted',
    );

    // 5. Private delivery succeeds without courier name and persists delivery_mode = 'private'
    const privateOrder = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_mode: 'private',
        delivery_customer_name: 'كريم حسن',
        delivery_customer_phone: '01122334455',
        delivery_address: 'شبرا',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(privateOrder.status, 201, 'private delivery succeeds without courier name');
    const privateRow = db
      .prepare(
        'SELECT delivery_mode, delivery_customer_name, delivery_customer_phone, delivery_courier_name, delivery_address FROM orders WHERE id = ?',
      )
      .get(privateOrder.data.order.id);
    assert.deepEqual(
      { ...privateRow },
      {
        delivery_mode: 'private',
        delivery_customer_name: 'كريم حسن',
        delivery_customer_phone: '01122334455',
        delivery_courier_name: null,
        delivery_address: 'شبرا',
      },
    );

    // 6. External delivery persists mode, customer name, customer phone, courier name, address, and note
    const externalOrder = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_mode: 'external',
        delivery_customer_name: 'منى سعيد',
        delivery_customer_phone: '+20 122 334 4556',
        delivery_courier_name: '  محمود المندوب  ',
        delivery_address: 'الدقي - شارع مصدق',
        delivery_note: 'اتصل قبل الوصول',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(externalOrder.status, 201, 'external delivery with courier name succeeds');
    const externalRow = db
      .prepare(
        'SELECT delivery_mode, delivery_customer_name, delivery_customer_phone, delivery_courier_name, delivery_address, delivery_note FROM orders WHERE id = ?',
      )
      .get(externalOrder.data.order.id);
    assert.deepEqual(
      { ...externalRow },
      {
        delivery_mode: 'external',
        delivery_customer_name: 'منى سعيد',
        delivery_customer_phone: '+20 122 334 4556',
        delivery_courier_name: 'محمود المندوب',
        delivery_address: 'الدقي - شارع مصدق',
        delivery_note: 'اتصل قبل الوصول',
      },
    );

    // 7. Supervisor can filter by delivery_mode and search by customer name or courier name
    const onlyExternal = await api(baseUrl, '/api/orders?delivery_mode=external', {
      headers: owner.authHeader,
    });
    assert.equal(onlyExternal.status, 200);
    assert.equal(onlyExternal.data.orders.length, 1);
    assert.equal(onlyExternal.data.orders[0].id, externalOrder.data.order.id);
    assert.equal(onlyExternal.data.orders[0].delivery_courier_name, 'محمود المندوب');

    const onlyPrivate = await api(baseUrl, '/api/orders?delivery_mode=private', {
      headers: owner.authHeader,
    });
    assert.equal(onlyPrivate.status, 200);
    assert.ok(
      onlyPrivate.data.orders.every((o: any) => o.delivery_mode === 'private'),
      'delivery_mode=private returns only private delivery orders',
    );
    assert.ok(
      onlyPrivate.data.orders.some((o: any) => o.id === privateOrder.data.order.id),
      'delivery_mode=private includes the created private delivery order',
    );

    const searchByCourier = await api(
      baseUrl,
      `/api/orders?search=${encodeURIComponent('محمود المندوب')}`,
      { headers: owner.authHeader },
    );
    assert.equal(searchByCourier.status, 200);
    assert.equal(searchByCourier.data.orders.length, 1);
    assert.equal(searchByCourier.data.orders[0].id, externalOrder.data.order.id);

    const searchByCustomer = await api(
      baseUrl,
      `/api/orders?search=${encodeURIComponent('كريم حسن')}`,
      { headers: owner.authHeader },
    );
    assert.equal(searchByCustomer.status, 200);
    assert.equal(searchByCustomer.data.orders.length, 1);
    assert.equal(searchByCustomer.data.orders[0].id, privateOrder.data.order.id);

    const searchByPhone = await api(
      baseUrl,
      `/api/orders?search=${encodeURIComponent('1223344556')}`,
      { headers: owner.authHeader },
    );
    assert.equal(searchByPhone.status, 200);
    assert.equal(searchByPhone.data.orders.length, 1);
    assert.equal(searchByPhone.data.orders[0].id, externalOrder.data.order.id);

    const invalidFilter = await api(baseUrl, '/api/orders?delivery_mode=unknown', {
      headers: owner.authHeader,
    });
    assert.equal(invalidFilter.status, 400);

    // 8. Non-delivery orders ignore delivery_mode and delivery_courier_name
    const takeaway = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'takeaway',
        delivery_mode: 'external',
        delivery_courier_name: 'Should Not Store',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(takeaway.status, 201);
    const takeawayRow = db
      .prepare('SELECT delivery_mode, delivery_courier_name FROM orders WHERE id = ?')
      .get(takeaway.data.order.id);
    assert.deepEqual(
      { ...takeawayRow },
      { delivery_mode: null, delivery_courier_name: null },
    );
  } finally {
    server.close();
    closeDatabase();
  }
});

test('delivery customer name: redacted from cloud sync outbox and resolved by slip/KOT builders', async () => {
  const db = initTestDb();
  const owner = seedOwnerUser(db);
  seedCategory(db, 'cat-1', 'Burgers');
  seedProduct(db, 'prod-1', 'cat-1', 'Raheeb Burger', 120);
  db.prepare("UPDATE settings SET value = '1' WHERE key = 'cloud_sync_enabled'").run();
  db.prepare("UPDATE settings SET value = '1' WHERE key = 'cloud_orders_enabled'").run();
  const { baseUrl, server } = await startServer(testApp());
  const beforeCount = db.prepare('SELECT COUNT(*) AS c FROM orders').get().c;

  try {
    const created = await api(baseUrl, '/api/orders', {
      method: 'POST',
      headers: owner.authHeader,
      body: {
        type: 'delivery',
        delivery_mode: 'external',
        delivery_customer_name: 'محمد طارق',
        delivery_customer_phone: '01555667788',
        delivery_courier_name: 'ياسر المندوب',
        delivery_address: 'مدينة نصر',
        items: [{ product_id: 'prod-1', quantity: 1 }],
      },
    });
    assert.equal(created.status, 201);

    cloudSync.recordOrderChanged(created.data.order.id);
    const outbox = await waitForOutboxRow(db);
    assert.ok(outbox, 'cloud sync queued an order snapshot');
    const payload = JSON.parse(outbox.payload);
    assert.ok(!('delivery_customer_name' in payload), 'delivery_customer_name is redacted');
    assert.ok(!('delivery_customer_phone' in payload), 'delivery_customer_phone is redacted');
    assert.ok(!('delivery_courier_name' in payload), 'delivery_courier_name is redacted');
    assert.ok(!JSON.stringify(payload).includes('محمد طارق'), 'no fragment leaks in outbox');
    assert.ok(!JSON.stringify(payload).includes('01555667788'), 'no phone fragment leaks in outbox');
    assert.ok(!JSON.stringify(payload).includes('ياسر المندوب'), 'no courier fragment leaks in outbox');

    // Delivery slip resolves delivery_customer_name and delivery_customer_phone when contact is empty
    const slipData = buildDeliverySlipPrintData(
      {
        order_number: created.data.order.order_number,
        created_at: created.data.order.created_at,
        type: 'delivery',
        delivery_customer_name: 'محمد طارق',
        delivery_customer_phone: '01555667788',
        delivery_address: 'مدينة نصر',
      },
      created.data.order.items,
      { name: '', phone: '', address: 'مدينة نصر' },
    );
    assert.equal(slipData.contact.name, 'محمد طارق');
    assert.equal(slipData.contact.phone, '01555667788');

    // KOT resolves delivery_customer_name even without linked customer
    const kotData = buildKotPrintData(
      {
        order_number: created.data.order.order_number,
        created_at: created.data.order.created_at,
        type: 'delivery',
        delivery_customer_name: 'محمد طارق',
      },
      created.data.order.items,
      'Grill',
    );
    assert.equal(kotData.order.customerName, 'محمد طارق');
  } finally {
    server.close();
    closeDatabase();
  }
});

test('delivery customer name: cart store and POS UI enforce required input on delivery orders', () => {
  const { useCartStore } = require('../frontend/src/store/cart');
  const { buildCartFingerprintFromState } = require('../frontend/src/lib/order-attempt');

  useCartStore.getState().clearCart();
  useCartStore.getState().setOrderType('delivery');
  assert.equal(useCartStore.getState().deliveryMode, 'private');
  assert.equal(useCartStore.getState().deliveryCustomerName, '');
  assert.equal(useCartStore.getState().deliveryCustomerPhone, '');
  assert.equal(useCartStore.getState().deliveryCourierName, '');

  useCartStore.getState().setDeliveryCustomerName('خالد سمير');
  useCartStore.getState().setDeliveryCustomerPhone('01098765432');
  useCartStore.getState().setDeliveryMode('external');
  useCartStore.getState().setDeliveryCourierName('عمر المندوب');
  assert.equal(useCartStore.getState().deliveryMode, 'external');
  assert.equal(useCartStore.getState().deliveryCustomerName, 'خالد سمير');
  assert.equal(useCartStore.getState().deliveryCustomerPhone, '01098765432');
  assert.equal(useCartStore.getState().deliveryCourierName, 'عمر المندوب');

  const fp = JSON.parse(buildCartFingerprintFromState(useCartStore.getState(), []));
  assert.equal(fp.delivery_mode, 'external');
  assert.equal(fp.delivery_customer_name, 'خالد سمير');
  assert.equal(fp.delivery_customer_phone, '01098765432');
  assert.equal(fp.delivery_courier_name, 'عمر المندوب');

  // Switching back to private keeps the optional courier name
  useCartStore.getState().setDeliveryMode('private');
  assert.equal(useCartStore.getState().deliveryCourierName, 'عمر المندوب');

  // Switching away from delivery clears delivery fields
  useCartStore.getState().setOrderType('takeaway');
  assert.equal(useCartStore.getState().deliveryMode, 'private');
  assert.equal(useCartStore.getState().deliveryCustomerName, '');
  assert.equal(useCartStore.getState().deliveryCustomerPhone, '');
  assert.equal(useCartStore.getState().deliveryCourierName, '');

  // Selecting a linked customer prefills deliveryCustomerName and deliveryCustomerPhone when switching to delivery
  useCartStore.getState().setCustomer({
    id: 'c1',
    name: 'ليلى حسن',
    phone: '01000000000',
    country_code: '+20',
    email: null,
  });
  useCartStore.getState().setOrderType('delivery');
  assert.equal(useCartStore.getState().deliveryCustomerName, 'ليلى حسن');
  assert.equal(useCartStore.getState().deliveryCustomerPhone, '01000000000');

  // Verify translation keys exist across all bundled locale files
  const messagesDir = path.join(__dirname, '../frontend/src/lib/i18n/messages');
  for (const file of fs.readdirSync(messagesDir).filter((f: string) => f.endsWith('.json'))) {
    const msgs = JSON.parse(fs.readFileSync(path.join(messagesDir, file), 'utf8'));
    for (const key of [
      'deliveryMode',
      'deliveryModePrivate',
      'deliveryModeExternal',
      'deliveryCustomerName',
      'deliveryCustomerNamePlaceholder',
      'deliveryCustomerNameRequired',
      'deliveryCustomerPhone',
      'deliveryCustomerPhonePlaceholder',
      'deliveryCustomerPhoneRequired',
      'deliveryCourierName',
      'deliveryCourierNamePlaceholder',
      'deliveryCourierNameRequired',
    ]) {
      assert.ok(
        typeof msgs.pos?.[key] === 'string' && msgs.pos[key].trim().length > 0,
        `${file}: missing pos.${key}`,
      );
    }
    for (const key of [
      'deliveryDetails',
      'deliveryModePrivate',
      'deliveryModeExternal',
      'allDeliveryModes',
      'filterByDeliveryMode',
      'deliveryCustomer',
      'deliveryPhone',
      'deliveryCourier',
      'deliveryAddressLabel',
      'deliveryNoteLabel',
    ]) {
      assert.ok(
        typeof msgs.orders?.[key] === 'string' && msgs.orders[key].trim().length > 0,
        `${file}: missing orders.${key}`,
      );
    }
  }

  // Verify POS UI source wires required attributes and preflight guards
  const cartPanelSrc = fs.readFileSync(
    path.join(__dirname, '../frontend/src/components/pos/CartPanel.tsx'),
    'utf8',
  );
  assert.ok(cartPanelSrc.includes('pos-delivery-mode-toggle'));
  assert.ok(cartPanelSrc.includes('pos-delivery-customer-name-inline-input'));
  assert.ok(cartPanelSrc.includes('pos-delivery-customer-phone-inline-input'));
  assert.ok(cartPanelSrc.includes('pos-delivery-courier-name-inline-input'));
  assert.ok(cartPanelSrc.includes('aria-required="true"'));

  const drawerSrc = fs.readFileSync(
    path.join(__dirname, '../frontend/src/components/pos/OrderDetailsDrawer.tsx'),
    'utf8',
  );
  assert.ok(drawerSrc.includes('pos-delivery-mode-drawer-toggle'));
  assert.ok(drawerSrc.includes('pos-delivery-customer-name-input'));
  assert.ok(drawerSrc.includes('pos-delivery-customer-phone-input'));
  assert.ok(drawerSrc.includes('pos-delivery-courier-name-input'));
  assert.ok(drawerSrc.includes('aria-required="true"'));

  const posPageSrc = fs.readFileSync(
    path.join(__dirname, '../frontend/src/app/(dashboard)/pos/page.tsx'),
    'utf8',
  );
  assert.ok(posPageSrc.includes("cart.orderType === 'delivery' && !cart.deliveryCustomerName.trim()"));
  assert.ok(posPageSrc.includes("cart.orderType === 'delivery' && !cart.deliveryCustomerPhone.trim()"));
  assert.ok(posPageSrc.includes("cart.deliveryMode === 'external'"));
  assert.ok(posPageSrc.includes('!cart.deliveryCourierName.trim()'));

  const detailPanelSrc = fs.readFileSync(
    path.join(__dirname, '../frontend/src/components/orders/OrderDetailPanel.tsx'),
    'utf8',
  );
  assert.ok(detailPanelSrc.includes('order-detail-delivery-info'));
  assert.ok(detailPanelSrc.includes('delivery_courier_name'));

  const ordersPageSrc = fs.readFileSync(
    path.join(__dirname, '../frontend/src/app/(dashboard)/orders/page.tsx'),
    'utf8',
  );
  assert.ok(ordersPageSrc.includes('orders-delivery-mode-filter'));
});
