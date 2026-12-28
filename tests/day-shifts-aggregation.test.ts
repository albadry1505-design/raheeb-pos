/**
 * Multi-shift day aggregation & day-close workflow test.
 *
 * Usage: node tests/run-electron-node-test.cjs tests/day-shifts-aggregation.test.ts
 */

const Module = require('module');
const originalLoad = Module._load;
const fs = require('fs');
const os = require('os');
const path = require('path');
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-day-shifts-agg-'));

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

process.env.JWT_SECRET = 'test-secret-day-shifts-agg';

const express = require('express');
const expressRateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { mock } = require('node:test');
const {
  initDatabase,
  getDatabase,
  closeDatabase,
  now,
  localDateInTimezone,
} = require('../main/db');
const { getJWTSecret } = require('../main/routes/auth');
const { cashSessionRoutes } = require('../main/routes/cash-sessions');
const { cashClosureRoutes } = require('../main/routes/cash-closures');
const { businessDayRoutes } = require('../main/routes/business-days');
const { reportRoutes } = require('../main/routes/reports');
const { billRoutes } = require('../main/routes/bills');
const { refundRoutes } = require('../main/routes/refunds');
const {
  createExpense,
  createExpenseCategory,
  recordExpensePayment,
  reverseExpensePayment,
} = require('../main/services/expenses');

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(`  ✗ ${message}`);
  }
}

function assertEqual(actual: unknown, expected: unknown, message: string) {
  if (actual === expected) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(
      `  ✗ ${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`,
    );
  }
}

async function main() {
  console.log('Multi-shift day aggregation & day-close workflow');
  console.log('='.repeat(55));

  initDatabase();
  const db = getDatabase();

  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('country', 'EG', ?) ON CONFLICT(key) DO UPDATE SET value='EG', updated_at=excluded.updated_at`,
  ).run(now());
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('currency', 'EGP', ?) ON CONFLICT(key) DO UPDATE SET value='EGP', updated_at=excluded.updated_at`,
  ).run(now());
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('timezone', 'UTC', ?) ON CONFLICT(key) DO UPDATE SET value='UTC', updated_at=excluded.updated_at`,
  ).run(now());
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('business_day_start_time', '00:00', ?) ON CONFLICT(key) DO UPDATE SET value='00:00', updated_at=excluded.updated_at`,
  ).run(now());

  const hash = bcrypt.hashSync('pw', 10);
  for (const [id, name, email, role] of [
    ['owner-agg', 'Owner', 'owner-agg@test.local', 'owner'],
    ['cashier-1', 'Cashier One', 'c1@test.local', 'cashier'],
    ['cashier-2', 'Cashier Two', 'c2@test.local', 'cashier'],
  ] as const) {
    db.prepare(
      `INSERT INTO users (id, name, email, password, role, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(id, name, email, hash, role, now(), now());
  }

  const app = express();
  app.use(express.json());
  app.use(expressRateLimit({ windowMs: 60 * 1000, limit: 1000 }));
  app.use((req: any, res: any, next: any) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer '))
      return res.status(401).json({ error: 'Authentication required' });
    try {
      req.user = jwt.verify(authHeader.split(' ')[1], getJWTSecret());
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired token' });
    }
  });
  app.use('/api/cash-sessions', cashSessionRoutes);
  app.use('/api/cash-closures', cashClosureRoutes);
  app.use('/api/business-days', businessDayRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/bills', billRoutes);
  app.use('/api/refunds', refundRoutes);

  const token = (userId: string, email: string, role: string) =>
    jwt.sign({ userId, email, role }, getJWTSecret(), { expiresIn: '1h' });
  const ownerToken = token('owner-agg', 'owner-agg@test.local', 'owner');
  const cashier1Token = token('cashier-1', 'c1@test.local', 'cashier');
  const cashier2Token = token('cashier-2', 'c2@test.local', 'cashier');

  const today = localDateInTimezone(new Date(), 'UTC', '00:00');

  const seedPaidBill = (opts: {
    orderNumber: string;
    billNumber: string;
    userId: string;
    method: 'cash' | 'card';
    amount: number;
    sessionId: number;
  }) => {
    const ts = now();
    const orderRes = db
      .prepare(
        `INSERT INTO orders (order_number, status, total, subtotal, tax_amount, user_id, created_at, updated_at)
         VALUES (?, 'completed', ?, ?, 0, ?, ?, ?)`,
      )
      .run(opts.orderNumber, opts.amount, opts.amount, opts.userId, ts, ts);
    const paymentDetails = JSON.stringify([
      {
        method: opts.method,
        amount: opts.amount,
        timestamp: ts,
        cash_session_id: opts.sessionId,
      },
    ]);
    db.prepare(
      `INSERT INTO bills (bill_number, order_id, total, subtotal, tax_amount, paid_amount, balance, payment_status, payment_details, paid_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, ?, 0, 'paid', ?, ?, ?, ?)`,
    ).run(
      opts.billNumber,
      Number(orderRes.lastInsertRowid),
      opts.amount,
      opts.amount,
      opts.amount,
      paymentDetails,
      ts,
      ts,
      ts,
    );
  };

  // 1. Open Shift 1 (Cashier One, float 100 EGP = 10000 cents)
  const open1 = await request(app)
    .post('/api/cash-sessions/open')
    .set('Authorization', `Bearer ${cashier1Token}`)
    .send({ opening_float_cents: 10000 });
  assertEqual(open1.status, 200, 'Shift 1 opens cleanly (200)');
  const shift1Id = open1.body.id;

  seedPaidBill({
    orderNumber: 'ORD-S1-1',
    billNumber: 'INV-S1-1',
    userId: 'cashier-1',
    method: 'cash',
    amount: 200,
    sessionId: shift1Id,
  });
  seedPaidBill({
    orderNumber: 'ORD-S1-2',
    billNumber: 'INV-S1-2',
    userId: 'cashier-1',
    method: 'card',
    amount: 150,
    sessionId: shift1Id,
  });

  // Check close-preview includes full live shift summary
  const preview1 = await request(app)
    .get('/api/cash-sessions/current/close-preview')
    .set('Authorization', `Bearer ${cashier1Token}`);
  assertEqual(preview1.status, 200, 'Shift 1 close-preview returns 200');
  assertEqual(preview1.body?.summary?.bill_count, 2, 'Shift 1 preview bill_count = 2');
  assertEqual(
    preview1.body?.summary?.gross_collected_cents,
    35000,
    'Shift 1 preview gross = 35000 cents',
  );
  assertEqual(
    preview1.body?.summary?.expected_cash_cents,
    30000,
    'Shift 1 preview expected cash = 10000 + 20000',
  );

  // Close Shift 1 (counted 300 EGP = 30000 cents, variance 0)
  const close1 = await request(app)
    .post(`/api/cash-sessions/${shift1Id}/close`)
    .set('Authorization', `Bearer ${cashier1Token}`)
    .send({ counted_cash_cents: 30000, notes: 'Morning shift done' });
  assertEqual(close1.status, 200, 'Shift 1 closes cleanly (200)');
  assertEqual(close1.body?.variance_cents, 0, 'Shift 1 variance = 0');
  assertEqual(close1.body?.bill_count, 2, 'Shift 1 close returns bill_count = 2');
  assertEqual(close1.body?.net_collected_cents, 35000, 'Shift 1 close returns net = 35000');
  assert(close1.body?.z_number > 0, 'Shift 1 close returns z_number');

  // 2. Open Shift 2 (Cashier Two, float 0)
  const open2 = await request(app)
    .post('/api/cash-sessions/open')
    .set('Authorization', `Bearer ${cashier2Token}`)
    .send({ opening_float_cents: 0 });
  assertEqual(open2.status, 200, 'Shift 2 opens cleanly on same day (200)');
  const shift2Id = open2.body.id;

  seedPaidBill({
    orderNumber: 'ORD-S2-1',
    billNumber: 'INV-S2-1',
    userId: 'cashier-2',
    method: 'cash',
    amount: 400,
    sessionId: shift2Id,
  });

  // Check day-summary while Shift 2 is open
  const summaryMidDay = await request(app)
    .get(`/api/cash-sessions/day-summary?date=${today}`)
    .set('Authorization', `Bearer ${ownerToken}`);
  assertEqual(summaryMidDay.status, 200, 'day-summary returns 200');
  assertEqual(summaryMidDay.body?.day_closed, false, 'day_closed is false before day close');
  assertEqual(
    summaryMidDay.body?.shifts?.length,
    2,
    'day-summary returns both Shift 1 and Shift 2',
  );
  assertEqual(summaryMidDay.body?.summary?.closed_shifts, 1, '1 closed shift mid-day');
  assertEqual(summaryMidDay.body?.summary?.open_shifts, 1, '1 open shift mid-day');
  assertEqual(
    summaryMidDay.body?.summary?.total_bill_count,
    3,
    'aggregated bill count across both shifts = 3',
  );
  assertEqual(
    summaryMidDay.body?.summary?.total_net_collected_cents,
    75000,
    'aggregated net across both shifts = 75000',
  );

  // Check x-report surfaces blocking shift + both shifts
  const xBlocked = await request(app)
    .get(`/api/reports/x-report?date=${today}`)
    .set('Authorization', `Bearer ${ownerToken}`);
  assertEqual(xBlocked.status, 200, 'x-report returns 200');
  assertEqual(
    xBlocked.body?.xReport?.blockingOpenShift?.id,
    shift2Id,
    'x-report flags Shift 2 as blocking',
  );
  assertEqual(xBlocked.body?.xReport?.dayShifts?.length, 2, 'x-report includes both dayShifts');

  // Close Shift 2 (counted 390 EGP = 39000 cents, variance -1000)
  const close2 = await request(app)
    .post(`/api/cash-sessions/${shift2Id}/close`)
    .set('Authorization', `Bearer ${cashier2Token}`)
    .send({ counted_cash_cents: 39000, notes: 'Evening shift done' });
  assertEqual(close2.status, 200, 'Shift 2 closes cleanly (200)');
  assertEqual(close2.body?.variance_cents, -1000, 'Shift 2 variance = -1000');

  // 3. Close the Day (opening float 10000 mirrored from Shift 1, counted 69000 = 30000 + 39000)
  const dayClose = await request(app)
    .post('/api/cash-closures')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({
      business_date: today,
      opening_float_cents: 10000,
      counted_cash_cents: 69000,
      notes: 'Full day aggregated close',
    });
  assertEqual(dayClose.status, 201, `day close succeeds (201, got ${dayClose.status})`);
  assertEqual(dayClose.body?.zReport?.bill_count, 3, 'Day Z bill_count = 3');
  assertEqual(dayClose.body?.zReport?.gross_collected_cents, 75000, 'Day Z gross = 75000');
  assertEqual(
    dayClose.body?.zReport?.expected_cash_cents,
    70000,
    'Day Z expected cash = 10000 + 20000 + 40000',
  );
  assertEqual(dayClose.body?.zReport?.variance_cents, -1000, 'Day Z variance = -1000');
  assertEqual(dayClose.body?.dayShifts?.length, 2, 'Day close returns 2 shift details');
  assertEqual(
    dayClose.body?.dayShiftsSummary?.closed_shifts,
    2,
    'Day close summary shows 2 closed shifts',
  );
  assertEqual(
    dayClose.body?.dayShiftsSummary?.total_counted_cash_cents,
    69000,
    'Aggregated counted cash = 69000',
  );

  // 4. GET z-report returns dayShifts & dayShiftsSummary without mutating zReport keys
  const zGet = await request(app)
    .get(`/api/reports/z-report?date=${today}`)
    .set('Authorization', `Bearer ${ownerToken}`);
  assertEqual(zGet.status, 200, 'GET z-report returns 200');
  assertEqual(zGet.body?.dayShifts?.length, 2, 'GET z-report includes 2 dayShifts');
  assertEqual(
    zGet.body?.dayShifts?.[0]?.opened_by_name,
    'Cashier One',
    'Shift 1 operator preserved',
  );
  assertEqual(
    zGet.body?.dayShifts?.[1]?.opened_by_name,
    'Cashier Two',
    'Shift 2 operator preserved',
  );
  assertEqual(
    zGet.body?.dayShiftsSummary?.total_net_collected_cents,
    75000,
    'GET z-report summary net = 75000',
  );

  // 5. day-summary now reports day_closed = true
  const summaryClosed = await request(app)
    .get(`/api/cash-sessions/day-summary?date=${today}`)
    .set('Authorization', `Bearer ${ownerToken}`);
  assertEqual(summaryClosed.body?.day_closed, true, 'day-summary reports day_closed = true');
  assertEqual(
    summaryClosed.body?.day_z_number,
    dayClose.body.zReport.z_number,
    'day-summary carries day_z_number',
  );

  // 6. Exports include shift breakdown
  const htmlExport = await request(app)
    .get(`/api/reports/z-report/export?date=${today}&format=html`)
    .set('Authorization', `Bearer ${ownerToken}`);
  assertEqual(htmlExport.status, 200, 'HTML Z export returns 200');
  assert(
    htmlExport.text.includes('data-section="shifts"') &&
      htmlExport.text.includes('Cashier One') &&
      htmlExport.text.includes('Cashier Two'),
    'HTML Z export includes shifts breakdown with both cashiers',
  );

  const csvExport = await request(app)
    .get(`/api/reports/z-report/export?date=${today}&format=csv`)
    .set('Authorization', `Bearer ${ownerToken}`);
  assertEqual(csvExport.status, 200, 'CSV Z export returns 200');
  assert(
    csvExport.text.includes('Shift #1') && csvExport.text.includes('Shift #2'),
    'CSV Z export includes Shift #1 and Shift #2',
  );

  // 7. Opening a new shift on the closed day is rejected with 409
  const open3 = await request(app)
    .post('/api/cash-sessions/open')
    .set('Authorization', `Bearer ${cashier1Token}`)
    .send({ opening_float_cents: 0 });
  assertEqual(open3.status, 409, 'Opening shift on closed day returns 409');

  // 8. Manual business-day float behavior + perStaffShifts stale auto-close isolation + closed expected summary
  assertEqual(
    dayClose.body?.dayShiftsSummary?.total_closed_expected_cash_cents,
    70000,
    'Day summary exposes total_closed_expected_cash_cents = 70000',
  );
  // Clear closed marker cleanly in FK order so we can verify manual business-day float workflows
  db.prepare(`UPDATE cash_sessions SET closure_id = NULL, business_day_id = NULL`).run();
  db.prepare(`UPDATE business_days SET closure_id = NULL`).run();
  db.prepare(`DELETE FROM cash_drawer_movements`).run();
  db.prepare(`DELETE FROM bills`).run();
  db.prepare(`DELETE FROM orders`).run();
  db.prepare(`DELETE FROM cash_sessions`).run();
  db.prepare(`DELETE FROM business_days`).run();
  db.prepare(`DELETE FROM cash_closures`).run();

  // Case 8a: day opening_float_cents = 0 lets shift opening_float = 10000 carry expected cash to day close
  const bdayZeroOpen = await request(app)
    .post('/api/business-days/open')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ opening_float_cents: 0, notes: 'Zero day float' });
  assertEqual(bdayZeroOpen.status, 201, 'Business day opens with 0 manual float');
  const bdayZeroId = bdayZeroOpen.body.day.id;

  const shiftInZeroDay = await request(app)
    .post('/api/cash-sessions/open')
    .set('Authorization', `Bearer ${cashier1Token}`)
    .send({ opening_float_cents: 10000 });
  assertEqual(
    shiftInZeroDay.status,
    200,
    'Shift opens inside zero-float business day with 10000 float',
  );
  const shiftInZeroDayId = shiftInZeroDay.body.id;
  seedPaidBill({
    orderNumber: 'ORD-BD-01',
    billNumber: 'BILL-BD-01',
    userId: 'cashier-1',
    method: 'cash',
    amount: 50,
    sessionId: shiftInZeroDayId,
  });
  const closeShiftZeroDay = await request(app)
    .post(`/api/cash-sessions/${shiftInZeroDayId}/close`)
    .set('Authorization', `Bearer ${cashier1Token}`)
    .send({ counted_cash_cents: 15000 });
  assertEqual(closeShiftZeroDay.status, 200, 'Shift inside zero-float day closes cleanly');

  const closeBdayZero = await request(app)
    .post(`/api/business-days/${bdayZeroId}/close`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ counted_cash_cents: 15000 });
  assertEqual(closeBdayZero.status, 201, 'Zero-float business day closes cleanly');
  assertEqual(
    closeBdayZero.body?.zReport?.expected_cash_cents,
    15000,
    'Day with 0 manual float includes shift float + cash sales = 15000',
  );
  assertEqual(
    closeBdayZero.body?.zReport?.variance_cents,
    0,
    'Zero-float business day variance = 0',
  );

  // Case 8b: perStaffShifts=true isolates stale session auto-close to opened_by = current user
  await new Promise((r) => setTimeout(r, 1100));
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('one_shift_per_staff', 'true', ?)
     ON CONFLICT(key) DO UPDATE SET value = 'true', updated_at = excluded.updated_at`,
  ).run(now());
  const bdayTwo = await request(app)
    .post('/api/business-days/open')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ opening_float_cents: 8000 });
  assertEqual(bdayTwo.status, 201, 'Second business day opens with manual float 8000');
  const stalePast = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);
  db.prepare(
    `INSERT INTO cash_sessions (opened_by, opened_by_name, opened_at, opening_float_cents, status, business_day_id)
     VALUES ('cashier-2', 'Cashier Two', ?, 0, 'open', ?)`,
  ).run(stalePast, bdayTwo.body.day.id);

  const c1OpenWhileC2Stale = await request(app)
    .post('/api/cash-sessions/open')
    .set('Authorization', `Bearer ${cashier1Token}`)
    .send({ opening_float_cents: 10000 });
  assertEqual(c1OpenWhileC2Stale.status, 200, 'Cashier 1 opens shift under per-staff mode');
  const c2SessionStillOpen = db
    .prepare(
      `SELECT status FROM cash_sessions WHERE opened_by = 'cashier-2' AND business_day_id = ?`,
    )
    .get(bdayTwo.body.day.id) as { status: string };
  assertEqual(
    c2SessionStillOpen.status,
    'open',
    'Opening shift as Cashier 1 does not auto-close Cashier 2 stale session',
  );

  // Close both shifts and verify manual day opening float (8000) is NOT double-counted with shift float (10000)
  await request(app)
    .post(`/api/cash-sessions/${c1OpenWhileC2Stale.body.id}/close`)
    .set('Authorization', `Bearer ${cashier1Token}`)
    .send({ counted_cash_cents: 10000 });
  const c2OpenRow = db
    .prepare(`SELECT id FROM cash_sessions WHERE opened_by = 'cashier-2' AND business_day_id = ?`)
    .get(bdayTwo.body.day.id) as { id: number };
  await request(app)
    .post(`/api/cash-sessions/${c2OpenRow.id}/close`)
    .set('Authorization', `Bearer ${cashier2Token}`)
    .send({ counted_cash_cents: 0 });
  const closeBdayTwo = await request(app)
    .post(`/api/business-days/${bdayTwo.body.day.id}/close`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ counted_cash_cents: 8000 });
  assertEqual(closeBdayTwo.status, 201, 'Second business day closes cleanly');
  assertEqual(
    closeBdayTwo.body?.zReport?.expected_cash_cents,
    8000,
    'Manual day opening float (8000) excludes shift float movement (no double count)',
  );

  console.log('Manual-day ownership when consecutive days share a timestamp');
  mock.timers.enable({ apis: ['Date'], now: new Date('2040-02-12T23:58:00Z') });
  try {
    const ownerAuthorization = () => `Bearer ${token('owner-agg', 'owner-agg@test.local', 'owner')}`;
    db.prepare("UPDATE settings SET value = 'false' WHERE key = 'one_shift_per_staff'").run();
    db.prepare("UPDATE users SET pin_hash = ? WHERE id = 'owner-agg'").run(bcrypt.hashSync('1234', 10));
    const post = async (url: string, body: object, status: number = 200) => {
      const result = await request(app).post(url).set('Authorization', ownerAuthorization()).send(body);
      assertEqual(result.status, status, `${url} returns ${status}`);
      if (result.status !== status) throw new Error(JSON.stringify(result.body));
      return result.body;
    };
    const get = async (url: string) => {
      const result = await request(app).get(url).set('Authorization', ownerAuthorization());
      if (result.status !== 200) throw new Error(JSON.stringify(result.body));
      return result.body;
    };
    const makeBill = (number: string, amount: number) => {
      const order = db.prepare(`
        INSERT INTO orders (order_number, status, total, subtotal, tax_amount, user_id, created_at, updated_at)
        VALUES (?, 'served', ?, ?, 0, 'owner-agg', ?, ?)
      `).run(number, amount, amount, now(), now());
      return Number(db.prepare(`
        INSERT INTO bills (bill_number, order_id, total, subtotal, tax_amount, balance, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, ?, ?, ?)
      `).run(number, order.lastInsertRowid, amount, amount, amount, now(), now()).lastInsertRowid);
    };
    const first = await post('/api/business-days/open', { opening_float_cents: 0 }, 201);
    const firstShift = await post('/api/cash-sessions/open', { opening_float_cents: 10000 });
    const firstBill = makeBill('BOUNDARY-FIRST', 50);
    mock.timers.setTime(Date.parse('2040-02-12T23:59:59Z'));
    await post(`/api/bills/${firstBill}/payment`, { method: 'cash', amount: 50 });
    const sameSecondRefund = {
      bill_id: firstBill, method: 'cash', amount: 5, override_pin: '1234', approver_id: 'owner-agg',
    };
    await post('/api/refunds', sameSecondRefund, 201);
    const firstLive = (await get('/api/business-days/current')).day.live;
    assertEqual(firstLive.gross_collected_cents, 5000, 'Same-second cash payment is visible immediately');
    assertEqual(firstLive.expected_cash_cents, 14500, 'Same-second cash refund reduces expected cash');
    await post(`/api/cash-sessions/${firstShift.id}/close`, { counted_cash_cents: 14500 });
    const firstClose = await post(`/api/business-days/${first.day.id}/close`, { counted_cash_cents: 14500 }, 201);
    assertEqual(firstClose.zReport.gross_collected_cents, 5000, 'Day close includes its same-second payment');
    assertEqual(firstClose.zReport.refunded_cents, 500, 'Day close includes its same-second refund');
    assertEqual(firstClose.zReport.variance_cents, 0, 'First manual day cash reconciles');

    const betweenDaysBill = makeBill('BOUNDARY-BETWEEN', 9);
    await post(`/api/bills/${betweenDaysBill}/payment`, { method: 'card', amount: 9 });
    const second = await post('/api/business-days/open', { opening_float_cents: 0 }, 201);
    assertEqual(second.day.opened_at, firstClose.zReport.period_end, 'Opening again preserves the real clock second');
    assertEqual(second.day.live.gross_collected_cents, 0, 'Second day excludes earlier same-second payments and shiftless payments');
    const secondShift = await post('/api/cash-sessions/open', { opening_float_cents: 20000 });
    const firstFloat = db.prepare(
      "SELECT id, amount_cents FROM cash_drawer_movements WHERE business_day_id = ? AND movement_type = 'opening_float'",
    ).get(first.day.id);
    assertEqual(firstFloat.amount_cents, 10000, 'Second opening float leaves the first day intact');
    const movement = await post('/api/cash-closures/movements', {
      business_date: '2040-02-12', movement_type: 'pay_in', amount_cents: 700, reason: 'Cash deposit',
    }, 201);
    assertEqual(movement.movement.business_day_id, second.day.id, 'Drawer movement belongs to the second manual day');
    await post(`/api/cash-closures/movements/${firstFloat.id}/void`, { reason: 'Historical movement' }, 409);
    await post(`/api/cash-closures/movements/${movement.movement.id}/void`, { reason: 'Deposit withdrawn' });

    const expenseCategory = createExpenseCategory(db, { name: 'Test purchases', actorUserId: 'owner-agg' }).body.category;
    const expense = createExpense(db, {
      category_id: expenseCategory.id, description: 'Paper', incurred_on: '2040-02-12',
      amount_minor: 600, actorUserId: 'owner-agg',
    }).body.expense;
    const expensePayment = recordExpensePayment(db, expense.id, {
      amount_minor: 600, method: 'cash', actorUserId: 'owner-agg',
    }).body.payment;
    assertEqual(
      db.prepare('SELECT business_day_id FROM cash_drawer_movements WHERE id = ?')
        .get(expensePayment.cash_movement_id).business_day_id,
      second.day.id,
      'Expense cash payments use the active shift day after the earlier close',
    );
    reverseExpensePayment(db, expense.id, expensePayment.id, { reason: 'Purchase cancelled', actorUserId: 'owner-agg' });

    const secondBill = makeBill('BOUNDARY-SECOND', 100);
    await post(`/api/bills/${secondBill}/payment`, { method: 'cash', amount: 40 });
    const partial = (await get('/api/business-days/current')).day.live;
    assertEqual(partial.expected_cash_cents, 24000, 'Second day includes its same-second cash installment and opening float');
    assertEqual(partial.opening_float_cents, 20000, 'Second day records its own opening float');
    assertEqual(partial.gross_collected_cents, 0, 'Partial cash increases the drawer without settling the bill');
    mock.timers.setTime(Date.parse('2040-02-13T00:00:01Z'));
    await post(`/api/bills/${secondBill}/payment`, { method: 'card', amount: 60 });
    const correction = (await get(`/api/bills/${secondBill}`)).bill.payment_method_correction;
    assertEqual(correction.lines[0].correctable, true, 'Payment correction uses the open manual day across midnight');
    await post('/api/refunds', { ...sameSecondRefund, bill_id: secondBill, method: 'card', amount: 10 }, 201);
    await post(`/api/cash-sessions/${secondShift.id}/close`, { counted_cash_cents: 24000 });
    const secondClose = await post(`/api/business-days/${second.day.id}/close`, { counted_cash_cents: 24000 }, 201);
    assertEqual(secondClose.zReport.gross_collected_cents, 10000, 'Second day includes just its own settled bill');
    assertEqual(secondClose.zReport.refunded_cents, 1000, 'Second day includes just its own bill refund');
    assertEqual(secondClose.zReport.variance_cents, 0, 'Second manual day cash reconciles');

    const legacyBill = makeBill('BOUNDARY-LEGACY', 5);
    db.prepare("UPDATE bills SET paid_at = ?, paid_amount = 5, payment_status = 'paid', payment_details = NULL WHERE id = ?")
      .run(now(), legacyBill);
    const settled = (await get('/api/reports/financial-summary?start_date=2040-02-13&end_date=2040-02-13')).financialSummary;
    const methods = new Map(settled.paymentMethods.map((row: { method: string; total: number }) => [row.method, row.total]));
    assertEqual(settled.grossCollected, 105, 'Calendar report uses the true settlement date');
    assertEqual(settled.netCollected, 95, 'Calendar report subtracts the refund from the settled total');
    assertEqual(methods.get('cash'), 40, 'The earlier cash installment follows the settlement date');
    assertEqual(methods.get('card'), 50, 'The card amount is net of the refund');
    assertEqual(methods.get('unknown'), 5, 'Legacy settlements with missing detail still reconcile');

    db.prepare("UPDATE settings SET value = 'true' WHERE key = 'one_shift_per_staff'").run();
    const third = await post('/api/business-days/open', { opening_float_cents: 0 }, 201);
    const ownerShift = await post('/api/cash-sessions/open', { opening_float_cents: 3000 });
    const frozenCashier = token('cashier-2', 'c2@test.local', 'cashier');
    const cashierShift = await request(app).post('/api/cash-sessions/open')
      .set('Authorization', `Bearer ${frozenCashier}`).send({ opening_float_cents: 4000 });
    assertEqual(cashierShift.status, 200, 'A second staff shift opens in the active manual day');
    const totals = (await get('/api/business-days/current')).day.live;
    assertEqual(totals.opening_float_cents, 7000, 'Concurrent staff floats accumulate only in their manual day');
    await post(`/api/cash-sessions/${ownerShift.id}/close`, { counted_cash_cents: 3000 });
    await post(`/api/cash-sessions/${cashierShift.body.id}/close`, { counted_cash_cents: 4000 });
    const thirdClose = await post(`/api/business-days/${third.day.id}/close`, { counted_cash_cents: 7000 }, 201);
    assertEqual(thirdClose.zReport.variance_cents, 0, 'Per-staff manual day cash reconciles');
    assertEqual((await get(`/api/business-days/${second.day.id}`)).day.zReport.opening_float_cents, 20000, 'Prior snapshot remains unchanged');

    console.log('Drawer movements recorded after a manual day opens during an existing shift');
    mock.timers.setTime(Date.parse('2040-02-14T08:00:00Z'));
    db.prepare("UPDATE settings SET value = 'false' WHERE key = 'one_shift_per_staff'").run();
    const earlyShift = await post('/api/cash-sessions/open', { opening_float_cents: 10000 });
    const preDayMovement = await post('/api/cash-closures/movements', {
      business_date: '2040-02-14', movement_type: 'pay_in', amount_cents: 500, reason: 'Before day opened',
    }, 201);
    const mixedDay = await post('/api/business-days/open', { opening_float_cents: 10500 }, 201);
    const mixedBill = makeBill('BOUNDARY-EXISTING-SHIFT', 50);
    await post(`/api/bills/${mixedBill}/payment`, { method: 'cash', amount: 50 });
    const withdrawal = await post('/api/cash-closures/movements', {
      business_date: '2040-02-14', movement_type: 'pay_out', amount_cents: 2000, reason: 'During manual day',
    }, 201);
    assertEqual(withdrawal.movement.cash_session_id, earlyShift.id, 'Withdrawal keeps its original shift');
    assertEqual(withdrawal.movement.business_day_id, mixedDay.day.id, 'Withdrawal belongs to the active manual day');
    assertEqual(preDayMovement.movement.business_day_id, null, 'Same-second movement before day open is outside the manual day');
    assertEqual((await get('/api/cash-sessions/current')).business_day_id, null, 'Opening the day does not reassign the existing shift');

    const backdated = await post('/api/cash-closures/movements', {
      business_date: '2040-02-13', movement_type: 'pay_out', amount_cents: 100, reason: 'Prior closed date',
    }, 409);
    assertEqual(backdated.display_code, 'day_already_closed', 'An existing shift cannot bypass a calendar closure by backdating');
    const mixedExpense = createExpense(db, {
      category_id: expenseCategory.id, description: 'Filters', incurred_on: '2040-02-14',
      amount_minor: 600, actorUserId: 'owner-agg',
    }).body.expense;
    const mixedPayment = recordExpensePayment(db, mixedExpense.id, {
      amount_minor: 600, method: 'cash', actorUserId: 'owner-agg',
    }).body.payment;
    assertEqual((await get('/api/business-days/current')).day.live.expected_cash_cents, 12900, 'Cash expense reduces the manual-day drawer');
    reverseExpensePayment(db, mixedExpense.id, mixedPayment.id, { reason: 'Returned', actorUserId: 'owner-agg' });
    assertEqual((await get('/api/cash-sessions/current/close-preview')).summary.expected_cash_cents, 13500, 'Shift drawer includes the withdrawal and balanced expense entries');
    const mixedLive = (await get('/api/business-days/current')).day.live;
    assertEqual(mixedLive.pay_in_cents, 600, 'Only the expense reversal is a pay-in during the manual day');
    assertEqual(mixedLive.opening_float_cents, 10500, 'Manual day does not count the earlier shift float again');
    assertEqual(mixedLive.expected_cash_cents, 13500, 'Manual day and shift agree on the drawer balance');
    await post(`/api/cash-sessions/${earlyShift.id}/close`, { counted_cash_cents: 13500 });
    const mixedClose = await post(`/api/business-days/${mixedDay.day.id}/close`, { counted_cash_cents: 13500 }, 201);
    assertEqual(mixedClose.zReport.variance_cents, 0, 'Existing-shift withdrawal does not create a false shortfall');

    console.log('Payment method correction for a legacy overnight manual day');
    mock.timers.setTime(Date.parse('2040-02-16T23:59:49Z'));
    const installmentBill = makeBill('BOUNDARY-CROSS-DAY-INSTALLMENTS', 10);
    await post(`/api/bills/${installmentBill}/payment`, { method: 'card', amount: 4 });
    mock.timers.tick(1000);
    const night = await post('/api/business-days/open', { opening_float_cents: 0 }, 201);
    mock.timers.tick(20000);
    await post(`/api/bills/${installmentBill}/payment`, { method: 'card', amount: 6 });
    const nightBill = makeBill('BOUNDARY-LEGACY-OVERNIGHT', 50);
    await post(`/api/bills/${nightBill}/payment`, { method: 'card', amount: 50 });
    db.prepare(`
      UPDATE bills SET settled_business_day_id = NULL,
        payment_details = json_remove(payment_details, '$[0].business_day_id') WHERE id = ?
    `).run(nightBill);
    const getCorrection = async (billId: number) =>
      (await get(`/api/bills/${billId}`)).bill.payment_method_correction.lines[0];
    assertEqual((await getCorrection(nightBill)).correctable, true, 'Legacy shiftless card payment is correctable while its manual day is open');
    const nightClose = await post(`/api/business-days/${night.day.id}/close`, { counted_cash_cents: 0 }, 201);
    assertEqual(nightClose.zReport.payment_methods[0].method, 'card', 'Overnight Z stores the original card payment in the closing second');
    assertEqual(nightClose.zReport.payment_methods[0].total_cents, 6000, 'Closed settlement report includes both installments');
    assertEqual((await getCorrection(installmentBill)).reason, 'day_closed', 'An earlier unassigned installment is protected by its closed settlement day');
    const outsideBill = makeBill('BOUNDARY-EXPLICITLY-OUTSIDE', 25);
    await post(`/api/bills/${outsideBill}/payment`, { method: 'card', amount: 25 });
    const nextDay = await post('/api/business-days/open', { opening_float_cents: 0 }, 201);
    assertEqual((await getCorrection(outsideBill)).correctable, true, 'Explicitly unassigned payment in the same second is not captured by the legacy fallback');
    assertEqual((await getCorrection(nightBill)).reason, 'day_closed', 'Legacy payment is assigned to the closed day at the shared second');
    const denied = await request(app)
      .patch(`/api/bills/${nightBill}/payments/0/method`)
      .set('Authorization', ownerAuthorization())
      .send({ method: 'cash', reason: 'Cash tender correction', approver_id: 'owner-agg', override_pin: '1234' });
    assertEqual(denied.status, 409, 'Server rejects the legacy correction after the overnight close');
    assertEqual(denied.body.reason, 'day_closed', 'Mutation and read agree on the reason');
    assertEqual((await get(`/api/bills/${nightBill}`)).bill.payment_details[0].method, 'card', 'Rejected correction preserves the payment ledger');

    mock.timers.tick(1000);
    const openLegacyBill = makeBill('BOUNDARY-LEGACY-OPEN', 20);
    await post(`/api/bills/${openLegacyBill}/payment`, { method: 'card', amount: 20 });
    db.prepare(`
      UPDATE bills SET settled_business_day_id = NULL,
        payment_details = json_remove(payment_details, '$[0].business_day_id', '$[0].timestamp') WHERE id = ?
    `).run(openLegacyBill);
    const nextShift = await post('/api/cash-sessions/open', { opening_float_cents: 0 });
    const correctOpenLegacy = () => request(app)
      .patch(`/api/bills/${openLegacyBill}/payments/0/method`)
      .set('Authorization', ownerAuthorization())
      .set('Idempotency-Key', 'correct-legacy-open-day')
      .send({ method: 'cash', reason: 'Corrected at the register', approver_id: 'owner-agg', override_pin: '1234' });
    const corrected = await correctOpenLegacy();
    assertEqual(corrected.status, 200, 'A timestamp-less legacy line can be corrected into an open shift of the same manual day');
    assertEqual(corrected.body.bill?.payment_details[0].cash_session_id, nextShift.id, 'Cash correction is assigned to the active shift');
    assertEqual((await get('/api/cash-sessions/current')).expected_cash_cents, 2000, 'The cash correction increases the shift drawer once');
    await post(`/api/cash-sessions/${nextShift.id}/close`, { counted_cash_cents: 2000 });
    const correctedClose = await post(`/api/business-days/${nextDay.day.id}/close`, { counted_cash_cents: 2000 }, 201);
    assertEqual(correctedClose.zReport.variance_cents, 0, 'The corrected manual day reconciles');
    const replayed = await correctOpenLegacy();
    assertEqual(replayed.status, 200, 'An existing correction can be replayed after the day closes');
    assertEqual(replayed.body.idempotentReplay, true, 'The replay returns the committed correction');
    assertEqual((await get(`/api/business-days/${nextDay.day.id}`)).day.zReport.expected_cash_cents, 2000, 'The replay does not change the closed cash snapshot');
  } finally {
    mock.timers.reset();
  }

  closeDatabase();
  fs.rmSync(testDir, { recursive: true, force: true });

  console.log('='.repeat(55));
  console.log(`Passed: ${passed}, Failed: ${failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  try {
    closeDatabase();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
