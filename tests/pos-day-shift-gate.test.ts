/**
 * Mandatory POS business-day + shift gate test suite.
 *
 * Usage: node tests/run-electron-node-test.cjs tests/pos-day-shift-gate.test.ts
 */

const Module = require('module');
const originalLoad = Module._load;
const fs = require('fs');
const os = require('os');
const path = require('path');
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-pos-day-shift-gate-'));

Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') {
    return {
      app: {
        isPackaged: true,
        getPath: () => testDir,
        getVersion: () => 'test',
      },
    };
  }
  return originalLoad.apply(this, arguments as any);
};

process.env.JWT_SECRET = 'test-secret-pos-day-shift-gate';

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { initDatabase, getDatabase, closeDatabase, now } = require('../main/db');
const { getJWTSecret } = require('../main/routes/auth');
const { businessDayRoutes } = require('../main/routes/business-days');
const { cashSessionRoutes } = require('../main/routes/cash-sessions');
const { cashClosureRoutes } = require('../main/routes/cash-closures');
const { orderRoutes } = require('../main/routes/orders');
const { billRoutes } = require('../main/routes/bills');
const { heldOrderRoutes } = require('../main/routes/held-orders');
const { refundRoutes } = require('../main/routes/refunds');
const { printerRoutes } = require('../main/routes/printers');
const {
  isClosedBooksRejection,
  isShiftRequiredRejection,
} = require('../frontend/src/lib/operation-failure');

function assertOrThrow(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
  console.log(`  ✓ ${message}`);
}

function assertEqualOrThrow(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(
      `ASSERTION FAILED: ${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`,
    );
  }
  console.log(`  ✓ ${message}`);
}

async function main() {
  console.log('POS business-day + shift gate enforcement');
  console.log('='.repeat(55));

  initDatabase();
  const db = getDatabase();

  const ts = now();
  const upsertSetting = db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  upsertSetting.run('country', 'EG', ts);
  upsertSetting.run('currency', 'EGP', ts);
  upsertSetting.run('timezone', 'UTC', ts);
  upsertSetting.run('business_day_start_time', '00:00', ts);
  upsertSetting.run('require_open_shift', 'false', ts);
  upsertSetting.run('one_shift_per_staff', 'false', ts);

  const hash = bcrypt.hashSync('pw', 10);
  for (const [id, name, email, role] of [
    ['owner-gate', 'Owner', 'owner-gate@test.local', 'owner'],
    ['cashier-a', 'Cashier A', 'cashier-a@test.local', 'cashier'],
    ['cashier-b', 'Cashier B', 'cashier-b@test.local', 'cashier'],
  ] as const) {
    db.prepare(
      `INSERT INTO users (id, name, email, password, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(id, name, email, hash, role, ts, ts);
  }

  db.prepare(
    `INSERT INTO categories (id, name, sort_order, is_active, created_at, updated_at)
     VALUES ('cat-gate', 'Burgers', 1, 1, ?, ?)`,
  ).run(ts, ts);
  db.prepare(
    `INSERT INTO products (id, name, price, category_id, is_active, created_at, updated_at)
     VALUES ('prod-gate', 'Classic Burger', 100, 'cat-gate', 1, ?, ?)`,
  ).run(ts, ts);
  db.prepare(
    `INSERT INTO tables (id, number, capacity, status, created_at, updated_at)
     VALUES ('tbl-gate', 'T1', 4, 'available', ?, ?)`,
  ).run(ts, ts);

  const sign = (userId: string, role: string) =>
    jwt.sign({ userId, role }, getJWTSecret(), { expiresIn: '1h' });
  const ownerToken = sign('owner-gate', 'owner');
  const cashierAToken = sign('cashier-a', 'cashier');
  const cashierBToken = sign('cashier-b', 'cashier');

  const app = express();
  app.use(express.json());
  app.use((req: any, res: any, next: any) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    try {
      req.user = jwt.verify(authHeader.split(' ')[1], getJWTSecret());
      next();
    } catch {
      return res.status(401).json({ error: 'Invalid token' });
    }
  });
  app.use('/api/business-days', businessDayRoutes);
  app.use('/api/cash-sessions', cashSessionRoutes);
  app.use('/api/cash-closures', cashClosureRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/bills', billRoutes);
  app.use('/api/held-orders', heldOrderRoutes);
  app.use('/api/refunds', refundRoutes);
  app.use('/api/printers', printerRoutes);

  // 1. No auth / no permission still returns 401/403 (never leaks 409 state).
  const unauthRes = await request(app).post('/api/orders').send({ items: [] });
  assertEqualOrThrow(unauthRes.status, 401, 'unauthenticated order create returns 401');

  const unauthDayOpen = await request(app)
    .post('/api/business-days/open')
    .set('Authorization', `Bearer ${cashierAToken}`)
    .send({ opening_float_cents: 0 });
  assertEqualOrThrow(unauthDayOpen.status, 403, 'cashier cannot open business day without permission');

  // 2. With NO open business day and NO open shift -> business_day_required (409).
  const shiftNoDay = await request(app)
    .post('/api/cash-sessions/open')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ opening_float_cents: 0 });
  assertEqualOrThrow(shiftNoDay.status, 409, 'opening shift without open business day returns 409');
  assertEqualOrThrow(
    shiftNoDay.body?.display_code,
    'business_day_required',
    'opening shift without open business day returns business_day_required',
  );

  const orderNoDay = await request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({
      type: 'takeaway',
      items: [{ product_id: 'prod-gate', quantity: 1 }],
    });
  assertEqualOrThrow(orderNoDay.status, 409, 'order create without open day returns 409');
  assertEqualOrThrow(
    orderNoDay.body?.display_code,
    'business_day_required',
    'order create without open day returns business_day_required',
  );

  const holdNoDay = await request(app)
    .post('/api/held-orders')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({
      tableId: 'tbl-gate',
      items: [{ product: { id: 'prod-gate', name: 'Classic Burger', price: 100 }, quantity: 1 }],
    });
  assertEqualOrThrow(holdNoDay.status, 409, 'hold order without open day returns 409');
  assertEqualOrThrow(
    holdNoDay.body?.display_code,
    'business_day_required',
    'hold order without open day returns business_day_required',
  );

  const billGenNoDay = await request(app)
    .post('/api/bills/generate')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ order_id: 'missing' });
  assertEqualOrThrow(billGenNoDay.status, 409, 'bill generate without open day returns 409');
  assertEqualOrThrow(
    billGenNoDay.body?.display_code,
    'business_day_required',
    'bill generate without open day returns business_day_required',
  );

  const payCardNoDay = await request(app)
    .post('/api/bills/missing/payment')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ method: 'card', amount: 100 });
  assertEqualOrThrow(payCardNoDay.status, 409, 'card payment without open day returns 409');
  assertEqualOrThrow(
    payCardNoDay.body?.display_code,
    'business_day_required',
    'card payment without open day returns business_day_required',
  );

  const refundNoDay = await request(app)
    .post('/api/refunds')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ bill_id: 'missing', method: 'card', amount_cents: 100 });
  assertEqualOrThrow(refundNoDay.status, 409, 'refund without open day returns 409');
  assertEqualOrThrow(
    refundNoDay.body?.display_code,
    'business_day_required',
    'refund without open day returns business_day_required',
  );

  const kickNoDay = await request(app)
    .post('/api/printers/kick-drawer')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({});
  assertEqualOrThrow(kickNoDay.status, 409, 'kick drawer without open day returns 409');
  assertEqualOrThrow(
    kickNoDay.body?.display_code,
    'business_day_required',
    'kick drawer without open day returns business_day_required',
  );

  const today = new Date().toISOString().slice(0, 10);
  const moveNoDay = await request(app)
    .post('/api/cash-closures/movements')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({
      business_date: today,
      movement_type: 'pay_in',
      amount_cents: 500,
      reason: 'test',
    });
  assertEqualOrThrow(moveNoDay.status, 409, 'cash movement without open day returns 409');
  assertEqualOrThrow(
    moveNoDay.body?.display_code,
    'business_day_required',
    'cash movement without open day returns business_day_required',
  );

  // 3. Open a business day, still NO shift -> cash_session_required (409).
  const openDayRes = await request(app)
    .post('/api/business-days/open')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ opening_float_cents: 10000 });
  assertEqualOrThrow(openDayRes.status, 201, 'owner opens business day');
  const dayId = openDayRes.body.day.id;

  const orderNoShift = await request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${cashierAToken}`)
    .send({
      type: 'takeaway',
      items: [{ product_id: 'prod-gate', quantity: 1 }],
    });
  assertEqualOrThrow(orderNoShift.status, 409, 'order create without open shift returns 409');
  assertEqualOrThrow(
    orderNoShift.body?.display_code,
    'cash_session_required',
    'order create without open shift returns cash_session_required',
  );

  const payCardNoShift = await request(app)
    .post('/api/bills/missing/payment')
    .set('Authorization', `Bearer ${cashierAToken}`)
    .send({ method: 'card', amount: 100 });
  assertEqualOrThrow(payCardNoShift.status, 409, 'card payment without open shift returns 409');
  assertEqualOrThrow(
    payCardNoShift.body?.display_code,
    'cash_session_required',
    'card payment without open shift returns cash_session_required (even when require_open_shift is false)',
  );

  const refundNoShift = await request(app)
    .post('/api/refunds')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ bill_id: 'missing', method: 'card', amount_cents: 100 });
  assertEqualOrThrow(refundNoShift.status, 409, 'refund without open shift returns 409');
  assertEqualOrThrow(
    refundNoShift.body?.display_code,
    'cash_session_required',
    'refund without open shift returns cash_session_required',
  );

  // 4. Open a shift -> linked to open business day, POS operations succeed.
  const openShiftRes = await request(app)
    .post('/api/cash-sessions/open')
    .set('Authorization', `Bearer ${cashierAToken}`)
    .send({ opening_float_cents: 5000 });
  assertEqualOrThrow(openShiftRes.status, 200, 'cashier opens shift after day is open');
  assertEqualOrThrow(
    openShiftRes.body.business_day_id,
    dayId,
    'opened shift links to the active business day',
  );
  const shiftId = openShiftRes.body.id;

  const orderOk = await request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${cashierAToken}`)
    .send({
      type: 'takeaway',
      items: [{ product_id: 'prod-gate', quantity: 1 }],
    });
  assertEqualOrThrow(orderOk.status, 201, 'order create succeeds with open day and shift');
  const orderId = orderOk.body.order?.id ?? orderOk.body.id;

  const billOk = await request(app)
    .post('/api/bills/generate')
    .set('Authorization', `Bearer ${cashierAToken}`)
    .send({ order_id: orderId });
  assertOrThrow(
    billOk.status === 200 || billOk.status === 201,
    `bill generate succeeds with open day and shift (got ${billOk.status}: ${JSON.stringify(billOk.body)})`,
  );
  const billId = billOk.body.bill?.id ?? billOk.body.id;
  const billTotal = billOk.body.bill?.total ?? billOk.body.total;

  const payOk = await request(app)
    .post(`/api/bills/${billId}/payment`)
    .set('Authorization', `Bearer ${cashierAToken}`)
    .send({ method: 'card', amount: billTotal });
  assertEqualOrThrow(payOk.status, 200, `card payment succeeds with open day and shift (${JSON.stringify(payOk.body)})`);

  // 5. Per-staff shifts: Cashier B without their own shift is blocked even while Cashier A's shift is open.
  upsertSetting.run('one_shift_per_staff', 'true', now());
  const orderBBlocked = await request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${cashierBToken}`)
    .send({
      type: 'takeaway',
      items: [{ product_id: 'prod-gate', quantity: 1 }],
    });
  assertEqualOrThrow(orderBBlocked.status, 409, 'per-staff shift blocks cashier B without own shift');
  assertEqualOrThrow(
    orderBBlocked.body?.display_code,
    'cash_session_required',
    'per-staff block returns cash_session_required',
  );
  upsertSetting.run('one_shift_per_staff', 'false', now());

  // 6. Close shift -> POS locked again with cash_session_required.
  const closeShiftRes = await request(app)
    .post(`/api/cash-sessions/${shiftId}/close`)
    .set('Authorization', `Bearer ${cashierAToken}`)
    .send({ counted_cash_cents: 5000 });
  assertEqualOrThrow(closeShiftRes.status, 200, 'cashier closes shift');

  const orderAfterShiftClose = await request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${cashierAToken}`)
    .send({
      type: 'takeaway',
      items: [{ product_id: 'prod-gate', quantity: 1 }],
    });
  assertEqualOrThrow(
    orderAfterShiftClose.status,
    409,
    'order create after closing shift returns 409',
  );
  assertEqualOrThrow(
    orderAfterShiftClose.body?.display_code,
    'cash_session_required',
    'order create after closing shift returns cash_session_required',
  );

  // 7. Close business day -> POS locked with business_day_required, and shift open blocked.
  const closeDayRes = await request(app)
    .post(`/api/business-days/${dayId}/close`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ counted_cash_cents: 5000 });
  assertEqualOrThrow(closeDayRes.status, 201, 'owner closes business day');

  const shiftAfterDayClose = await request(app)
    .post('/api/cash-sessions/open')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ opening_float_cents: 0 });
  assertEqualOrThrow(shiftAfterDayClose.status, 409, 'opening shift after closing day returns 409');
  assertEqualOrThrow(
    shiftAfterDayClose.body?.display_code,
    'business_day_required',
    'opening shift after closing day returns business_day_required',
  );

  // 8. Frontend classification helpers recognize business_day_required and cash_session_required.
  assertOrThrow(
    isClosedBooksRejection({ displayCode: 'business_day_required' }),
    'isClosedBooksRejection recognizes business_day_required',
  );
  assertOrThrow(
    isShiftRequiredRejection({ displayCode: 'cash_session_required' }),
    'isShiftRequiredRejection recognizes cash_session_required',
  );

  closeDatabase();
  fs.rmSync(testDir, { recursive: true, force: true });
  console.log('\nAll POS day+shift gate assertions passed!');
}

main().catch((err) => {
  console.error(err);
  try {
    closeDatabase();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(testDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  process.exit(1);
});
