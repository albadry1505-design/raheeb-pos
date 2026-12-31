/**
 * End-of-day private vs external delivery report print test suite.
 *
 * Usage: node tests/run-electron-node-test.cjs tests/delivery-report-print.test.ts
 */

const Module = require('module');
const originalLoad = Module._load;
const fs = require('fs');
const os = require('os');
const path = require('path');
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-delivery-report-print-'));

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

process.env.JWT_SECRET = 'test-secret-delivery-report-print';

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { assertOrThrow, assertEqualOrThrow } = require('./helpers/test-setup');
const { initDatabase, getDatabase, closeDatabase, now } = require('../main/db');
const { getJWTSecret } = require('../main/routes/auth');
const { reportRoutes } = require('../main/routes/reports');
const { buildDeliveryReportData } = require('../main/services/delivery-report');
const { buildDeliveryReportDocumentLines } = require('../main/printers/document-delivery-report');

async function main() {
  console.log('End-of-day delivery report print test');
  console.log('='.repeat(50));

  initDatabase();
  const db = getDatabase();

  const ts = now();
  for (const [key, value] of [
    ['country', 'EG'],
    ['currency', 'EGP'],
    ['timezone', 'UTC'],
    ['business_day_start_time', '00:00'],
    ['business_name', 'Raheeb Burger Test'],
  ] as const) {
    db.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
    ).run(key, value, ts);
  }

  const hash = bcrypt.hashSync('pw', 10);
  for (const [id, name, email, role] of [
    ['owner-dr', 'Owner', 'owner-dr@test.local', 'owner'],
    ['manager-dr', 'Manager', 'manager-dr@test.local', 'manager'],
    ['cashier-dr', 'Cashier', 'cashier-dr@test.local', 'cashier'],
  ] as const) {
    db.prepare(
      `INSERT INTO users (id, name, email, password, role, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(id, name, email, hash, role, ts, ts);
  }

  const signToken = (userId: string, role: string) =>
    jwt.sign({ userId, role }, getJWTSecret(), { expiresIn: '1h' });

  const ownerToken = signToken('owner-dr', 'owner');
  const managerToken = signToken('manager-dr', 'manager');
  const cashierToken = signToken('cashier-dr', 'cashier');

  // Seed a business day + a linked closure.
  const dayRes = db
    .prepare(
      `INSERT INTO business_days (day_number, status, opened_by, opened_by_name, opened_at, opening_float_cents, closed_at, closed_by, closed_by_name)
       VALUES (1, 'closed', 'owner-dr', 'Owner', '2026-12-30 09:00:00', 0, '2026-12-30 23:00:00', 'owner-dr', 'Owner')`,
    )
    .run();
  const dayId = Number(dayRes.lastInsertRowid);

  const closureRes = db
    .prepare(
      `INSERT INTO cash_closures (
        scope, business_date, period_start, period_end,
        opening_float_cents, expected_cash_cents, counted_cash_cents, variance_cents,
        gross_collected_cents, refunded_cents, net_collected_cents,
        bill_count, refund_count,
        payment_methods_json, staff_sales_json, tax_components_json,
        pay_in_cents, pay_out_cents, safe_drop_cents, cash_movements_json,
        z_number, closed_by, created_at, business_day_id
      ) VALUES (
        'day', '2026-12-30', '2026-12-30 09:00:00', '2026-12-30 23:00:00',
        0, 0, 0, 0,
        0, 0, 0,
        0, 0,
        '[]', '[]', '[]',
        0, 0, 0, '[]',
        1, 'owner-dr', '2026-12-30 23:00:00', ?
      )`,
    )
    .run(dayId);
  const closureId = Number(closureRes.lastInsertRowid);
  db.prepare(`UPDATE business_days SET closure_id = ? WHERE id = ?`).run(closureId, dayId);

  // Seed delivery orders: 2 private, 1 external, 1 cancelled private, 1 dine-in, 1 private on another day.
  const insertOrder = db.prepare(
    `INSERT INTO orders (
      order_number, user_id, type, delivery_mode,
      delivery_customer_name, delivery_courier_name, delivery_zone_name,
      delivery_charge, subtotal, total, status, created_at, updated_at
    ) VALUES (?, 'owner-dr', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const priv1Id = Number(
    insertOrder.run(
      'D-101',
      'delivery',
      'private',
      'Ahmed Ali',
      'Hassan',
      'Maadi',
      20,
      100,
      120,
      'completed',
      '2026-12-30 12:00:00',
      '2026-12-30 12:30:00',
    ).lastInsertRowid,
  );
  db.prepare(
    `INSERT INTO bills (bill_number, order_id, subtotal, total, paid_amount, balance, payment_status, payment_details, paid_at, settled_business_day_id, created_at, updated_at)
     VALUES ('B-101', ?, 120, 120, 120, 0, 'paid', '{"method":"cash","amount":120}', '2026-12-30 12:25:00', ?, '2026-12-30 12:00:00', '2026-12-30 12:25:00')`,
  ).run(priv1Id, dayId);

  // Private order unpaid (no bill yet)
  insertOrder.run(
    'D-102',
    'delivery',
    'private',
    'Sara Omar',
    'Hassan',
    'Nasr City',
    25,
    175,
    200,
    'ready',
    '2026-12-30 15:00:00',
    '2026-12-30 15:10:00',
  );

  // External order paid
  const ext1Id = Number(
    insertOrder.run(
      'D-103',
      'delivery',
      'external',
      'Mona Adel',
      'Talabat',
      'Dokki',
      30,
      120,
      150,
      'completed',
      '2026-12-30 17:00:00',
      '2026-12-30 17:30:00',
    ).lastInsertRowid,
  );
  db.prepare(
    `INSERT INTO bills (bill_number, order_id, subtotal, total, paid_amount, balance, payment_status, payment_details, paid_at, settled_business_day_id, created_at, updated_at)
     VALUES ('B-103', ?, 150, 150, 150, 0, 'paid', '{"method":"card","amount":150}', '2026-12-30 17:20:00', ?, '2026-12-30 17:00:00', '2026-12-30 17:20:00')`,
  ).run(ext1Id, dayId);

  // Cancelled private order (must be excluded)
  insertOrder.run(
    'D-104',
    'delivery',
    'private',
    'Cancelled Cust',
    'Hassan',
    'Maadi',
    20,
    80,
    100,
    'cancelled',
    '2026-12-30 18:00:00',
    '2026-12-30 18:05:00',
  );

  // Non-delivery order (must be excluded)
  insertOrder.run(
    'T-201',
    'dine_in',
    null,
    null,
    null,
    null,
    0,
    90,
    90,
    'completed',
    '2026-12-30 19:00:00',
    '2026-12-30 19:30:00',
  );

  // Other day private order (must be excluded from day 1)
  insertOrder.run(
    'D-999',
    'delivery',
    'private',
    'Next Day',
    'Hassan',
    'Maadi',
    15,
    85,
    100,
    'completed',
    '2026-12-31 12:00:00',
    '2026-12-31 12:30:00',
  );

  // 1. Service-level isolation & math assertions
  const privateReport = buildDeliveryReportData(db, {
    deliveryMode: 'private',
    businessDayId: dayId,
  });
  assertEqualOrThrow(privateReport.orders.length, 2, 'private report includes 2 non-cancelled orders');
  assertEqualOrThrow(privateReport.orders[0].orderNumber, 'D-101', 'private orders ordered ASC (first D-101)');
  assertEqualOrThrow(privateReport.orders[1].orderNumber, 'D-102', 'private orders ordered ASC (second D-102)');
  assertEqualOrThrow(privateReport.totals.deliveryChargeCents, 4500, 'private delivery fee sum = 45.00 EGP');
  assertEqualOrThrow(privateReport.totals.orderTotalCents, 32000, 'private orders total sum = 320.00 EGP');
  assertEqualOrThrow(privateReport.totals.netCollectedCents, 12000, 'private net collected = 120.00 EGP');
  assertEqualOrThrow(privateReport.totals.pendingCents, 20000, 'private pending balance = 200.00 EGP');
  assertEqualOrThrow(privateReport.byCourier.length, 1, 'private courier breakdown groups Hassan');
  assertEqualOrThrow(privateReport.byCourier[0].orderCount, 2, 'Hassan has 2 orders');

  const externalReport = buildDeliveryReportData(db, {
    deliveryMode: 'external',
    closureId,
  });
  assertEqualOrThrow(externalReport.orders.length, 1, 'external report via closureId includes 1 order');
  assertEqualOrThrow(externalReport.orders[0].orderNumber, 'D-103', 'external order is D-103');
  assertEqualOrThrow(externalReport.totals.deliveryChargeCents, 3000, 'external delivery fee sum = 30.00 EGP');
  assertEqualOrThrow(externalReport.totals.orderTotalCents, 15000, 'external order total = 150.00 EGP');
  assertEqualOrThrow(externalReport.totals.pendingCents, 0, 'external pending = 0');
  assertEqualOrThrow(externalReport.zNumber, 1, 'external report carries linked z_number');

  // Empty date check
  const emptyReport = buildDeliveryReportData(db, {
    deliveryMode: 'external',
    date: '2026-12-29',
  });
  assertEqualOrThrow(emptyReport.orders.length, 0, 'empty date has 0 external orders');

  // Document lines sanity check
  const settingsMap = Object.fromEntries(
    (db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>).map(
      (r) => [r.key, r.value],
    ),
  );
  const privateDoc = buildDeliveryReportDocumentLines(privateReport, settingsMap, { columns: 48 });
  assertOrThrow(privateDoc.lines.some((l) => l.includes('D-101')), 'private slip includes D-101');
  assertOrThrow(privateDoc.lines.some((l) => l.includes('D-102')), 'private slip includes D-102');
  assertOrThrow(!privateDoc.lines.some((l) => l.includes('D-103')), 'private slip excludes external D-103');
  assertOrThrow(!privateDoc.lines.some((l) => l.includes('D-104')), 'private slip excludes cancelled D-104');
  assertOrThrow(privateDoc.lines.some((l) => l.includes('تقرير دليفري خاص')), 'private slip has Arabic title');

  const externalDoc = buildDeliveryReportDocumentLines(externalReport, settingsMap, { columns: 48 });
  assertOrThrow(externalDoc.lines.some((l) => l.includes('D-103')), 'external slip includes D-103');
  assertOrThrow(!externalDoc.lines.some((l) => l.includes('D-101')), 'external slip excludes private D-101');
  assertOrThrow(externalDoc.lines.some((l) => l.includes('تقرير دليفري خارجي')), 'external slip has Arabic title');

  // 2. HTTP route tests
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
      res.status(401).json({ error: 'Invalid token' });
    }
  });
  app.use('/api/reports', reportRoutes);

  // Validation failures
  const badMode = await request(app)
    .post('/api/reports/delivery-report/print')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ delivery_mode: 'invalid', business_day_id: dayId });
  assertEqualOrThrow(badMode.status, 400, 'invalid delivery_mode returns 400');

  const noScope = await request(app)
    .post('/api/reports/delivery-report/print')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ delivery_mode: 'private' });
  assertEqualOrThrow(noScope.status, 400, 'missing scope returns 400');

  const twoScopes = await request(app)
    .post('/api/reports/delivery-report/print')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ delivery_mode: 'private', business_day_id: dayId, date: '2026-12-30' });
  assertEqualOrThrow(twoScopes.status, 400, 'conflicting scopes return 400');

  // RBAC: cashier lacks reports.view -> 403
  const cashierRes = await request(app)
    .post('/api/reports/delivery-report/print')
    .set('Authorization', `Bearer ${cashierToken}`)
    .send({ delivery_mode: 'private', business_day_id: dayId });
  assertEqualOrThrow(cashierRes.status, 403, 'cashier cannot print delivery report');

  // No default printer -> 409
  const noPrinterRes = await request(app)
    .post('/api/reports/delivery-report/print')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ delivery_mode: 'private', business_day_id: dayId });
  assertEqualOrThrow(noPrinterRes.status, 409, 'no default printer returns 409');

  // Configure default WebUSB printer (no socket I/O)
  db.prepare(
    `INSERT INTO printers (name, connection_type, is_default, created_at) VALUES ('Test WebUSB', 'webusb', 1, ?)`,
  ).run(ts);

  // Mock printDeliveryReport so raster/electron window isn't required in pure node test
  const thermal = require('../main/printers/thermal');
  const origPrint = thermal.printDeliveryReport;
  const DRAWER_PULSE = Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  let lastReport: any = null;
  thermal.printDeliveryReport = async (report: any) => {
    lastReport = report;
    const { buildDeliveryReportBody } = require('../main/printers/document-delivery-report');
    const { GENERIC_THERMAL_CAPABILITIES } = require('../shared/print/thermal-capabilities');
    const warnings: any[] = [];
    const bytes = buildDeliveryReportBody(
      report,
      settingsMap,
      {
        columns: 48,
        capabilities: {
          ...GENERIC_THERMAL_CAPABILITIES,
          shaping: { ...GENERIC_THERMAL_CAPABILITIES.shaping, arabic: true },
        },
      },
      warnings,
    );
    return { ok: true, bytes, connection_type: 'webusb', warnings };
  };

  try {
    const webusbRes = await request(app)
      .post('/api/reports/delivery-report/print')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ delivery_mode: 'private', business_day_id: dayId });
    assertEqualOrThrow(webusbRes.status, 200, 'manager can print private delivery report via WebUSB');
    assertEqualOrThrow(webusbRes.body.success, true, 'response success=true');
    assertEqualOrThrow(webusbRes.body.webusb, true, 'response webusb=true');
    assertEqualOrThrow(webusbRes.body.delivery_mode, 'private', 'response delivery_mode=private');
    assertEqualOrThrow(webusbRes.body.orderCount, 2, 'response orderCount=2');
    assertOrThrow(Array.isArray(webusbRes.body.bytes) && webusbRes.body.bytes.length > 0, 'response contains ESC/POS bytes');
    assertOrThrow(
      !Buffer.from(webusbRes.body.bytes).includes(DRAWER_PULSE),
      'delivery report bytes must NOT include cash drawer pulse',
    );
    assertEqualOrThrow(lastReport?.deliveryMode, 'private', 'dispatcher received private report');

    const extWebusbRes = await request(app)
      .post('/api/reports/delivery-report/print')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ delivery_mode: 'external', date: '2026-12-30' });
    assertEqualOrThrow(extWebusbRes.status, 200, 'owner can print external delivery report by date');
    assertEqualOrThrow(extWebusbRes.body.delivery_mode, 'external', 'response delivery_mode=external');
    assertEqualOrThrow(extWebusbRes.body.orderCount, 1, 'response orderCount=1');
  } finally {
    thermal.printDeliveryReport = origPrint;
  }

  console.log('\nAll delivery-report-print assertions passed.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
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
  });
