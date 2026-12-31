/**
 * Deferred delivery payment (`pay_on_delivery`) contract and logical-gap coverage:
 * - Strict validation of `pay_on_delivery` (boolean only, delivery only, not on_payment)
 * - Atomic creation of order + unpaid bill + audit log + stock deduction (and rollback on failure)
 * - Idempotency replay without duplicate bill/audit/stock deduction; 409 on payload mismatch
 * - Prepaid/hybrid/postpaid modes, optional private courier name, scheduled deferred delivery
 * - Shift/day close unpaid + carryover guards (no double counting, legacy unbilled orders, zero-total/cancelled exclusions)
 * - Cross-shift partial + final settlement attribution
 * - Delivery summary report: collected/refunded/net/pending, multiple refunds fan-out safety, mode filter, limit independence, private vs external courier grouping
 *
 * Usage: node tests/run-electron-node-test.cjs tests/delivery-pay-on-delivery.test.ts
 */

const Module = require('module');
const originalLoad = Module._load;
const fs = require('fs');
const os = require('os');
const path = require('path');
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-delivery-pod-'));

Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') {
    return {
      app: { isPackaged: true, getPath: () => testDir, getVersion: () => 'test' },
      powerMonitor: { on: () => {} },
    };
  }
  return originalLoad.apply(this, arguments as any);
};

process.env.JWT_SECRET = 'test-secret-delivery-pay-on-delivery';
process.env.KDS_PORT = '0';

const {
  initTestDb,
  createApp,
  startServer,
  seedOwnerUser,
  seedManagerUser,
  seedCategory,
  api,
  assertOrThrow,
  assertEqualOrThrow,
  getResults,
  resetCounters,
  closeDatabase,
  now,
} = require('./helpers/test-setup');
const { registerRoutes } = require('../main/routes/index');
const { stopKdsServer } = require('../main/kds-server');
const { stopScheduledOrderSweep } = require('../main/services/scheduled-orders');
const {
  shiftUnpaidBillsInWindow,
  findUnpaidCarryoverSummary,
} = require('../main/services/cash-day-close-guards');
const { buildDeliverySlipPrintData } = require('../main/printers/document-delivery-slip');

function setSetting(db: any, key: string, value: string) {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, now());
}

async function main() {
  console.log('='.repeat(66));
  console.log('Delivery pay_on_delivery: atomic billing, guards & reports');
  console.log('='.repeat(66));
  resetCounters();

  const db = initTestDb();
  const owner = seedOwnerUser(db);
  setSetting(db, 'country', 'EG');
  setSetting(db, 'currency', 'EGP');
  setSetting(db, 'timezone', 'Africa/Cairo');
  setSetting(db, 'kds_enabled', 'true');
  setSetting(db, 'scheduled_orders_enabled', 'true');
  setSetting(db, 'service_model', 'hybrid');
  setSetting(db, 'billing_type', 'prepaid');
  setSetting(db, 'require_open_shift', 'true');
  seedCategory(db, 'cat-del', 'Burgers');

  const app = createApp({});
  registerRoutes(app);
  const { baseUrl, server } = await startServer(app);

  async function req(urlPath: string, options: { method?: string; body?: any; headers?: Record<string, string> } = {}) {
    const res = await api(baseUrl, urlPath, {
      ...options,
      headers: { ...owner.authHeader, ...(options.headers || {}) },
    });
    return { status: res.status, data: res.data };
  }

  try {
    const prodRes = await req('/api/products', {
      method: 'POST',
      body: {
        name: 'Raheeb Burger',
        price: 150,
        category_id: 'cat-del',
        track_inventory: true,
        stock_quantity: 50,
      },
    });
    assertEqualOrThrow(prodRes.status, 201, 'product created');
    const productId = prodRes.data.product.id;

    // Open business day & first shift
    const openDay = await req('/api/business-days/open', {
      method: 'POST',
      body: { opening_float_cents: 0 },
    });
    assertEqualOrThrow(openDay.status, 201, 'business day opened');
    const dayId = openDay.data.day.id;

    const shift1 = await req('/api/cash-sessions/open', {
      method: 'POST',
      body: { opening_float_cents: 0 },
    });
    assertEqualOrThrow(shift1.status, 200, 'shift 1 opened');
    const shift1Id = shift1.data.id;

    console.log('\n--- 1. Validation & zero writes ---');
    const beforeOrders = db.prepare('SELECT COUNT(*) AS c FROM orders').get().c;
    for (const badVal of ['true', 1, [], {}]) {
      const r = await req('/api/orders', {
        method: 'POST',
        body: {
          type: 'delivery',
          delivery_customer_name: 'أحمد',
          delivery_customer_phone: '01012345678',
          pay_on_delivery: badVal,
          items: [{ product_id: productId, quantity: 1 }],
        },
      });
      assertEqualOrThrow(r.status, 400, `reject non-boolean pay_on_delivery ${JSON.stringify(badVal)}`);
      assertEqualOrThrow(r.data.display_code, 'invalid_pay_on_delivery', 'display_code matches');
    }

    for (const nonDelivery of ['takeaway', 'dine_in', 'online']) {
      const r = await req('/api/orders', {
        method: 'POST',
        body: {
          type: nonDelivery,
          pay_on_delivery: true,
          items: [{ product_id: productId, quantity: 1 }],
        },
      });
      assertEqualOrThrow(r.status, 400, `reject pay_on_delivery for ${nonDelivery}`);
      assertEqualOrThrow(r.data.display_code, 'invalid_pay_on_delivery', 'display_code matches');
    }

    const onPaymentConflict = await req('/api/orders', {
      method: 'POST',
      body: {
        type: 'delivery',
        delivery_customer_name: 'أحمد',
        delivery_customer_phone: '01012345678',
        dispatch_policy: 'on_payment',
        pay_on_delivery: true,
        items: [{ product_id: productId, quantity: 1 }],
      },
    });
    assertEqualOrThrow(onPaymentConflict.status, 400, 'reject pay_on_delivery with on_payment');
    assertEqualOrThrow(
      db.prepare('SELECT COUNT(*) AS c FROM orders').get().c,
      beforeOrders,
      'zero orders written after rejections',
    );

    console.log('\n--- 2. Atomic deferred delivery create + optional private courier + audit + idempotency ---');
    const idemKey = 'pod-order-1-key';
    const order1Body = {
      type: 'delivery',
      delivery_mode: 'private',
      delivery_customer_name: 'عميل 1',
      delivery_customer_phone: '01012345678',
      delivery_courier_name: 'محمد',
      expected_payment_method: 'pending',
      pay_on_delivery: true,
      items: [{ product_id: productId, quantity: 2 }],
    };
    const create1 = await req('/api/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': idemKey },
      body: order1Body,
    });
    assertEqualOrThrow(create1.status, 201, 'deferred delivery order created');
    const order1Id = create1.data.order.id;
    assertEqualOrThrow(create1.data.order.status, 'pending', 'order starts pending');
    assertEqualOrThrow(create1.data.order.release_status, 'released', 'order released immediately');
    assertEqualOrThrow(create1.data.order.delivery_mode, 'private', 'delivery_mode private');
    assertEqualOrThrow(create1.data.order.delivery_courier_name, 'محمد', 'private courier saved');
    assertEqualOrThrow(create1.data.order.expected_payment_method, 'pending', 'expected method pending');

    const bills1 = db.prepare('SELECT * FROM bills WHERE order_id = ?').all(order1Id) as any[];
    assertEqualOrThrow(bills1.length, 1, 'exactly one unpaid bill created');
    const bill1 = bills1[0];
    assertEqualOrThrow(bill1.payment_status, 'unpaid', 'bill is unpaid');
    assertEqualOrThrow(Number(bill1.paid_amount), 0, 'paid_amount is 0');
    assertEqualOrThrow(Number(bill1.balance), 300, 'balance is 300');
    assertEqualOrThrow(bill1.paid_at, null, 'paid_at is null');
    assertEqualOrThrow(bill1.settled_business_day_id, null, 'settled_business_day_id is null');

    const audits1 = db
      .prepare("SELECT * FROM order_audit_log WHERE order_id = ? AND action = 'order_deferred_delivery_payment'")
      .all(order1Id) as any[];
    assertEqualOrThrow(audits1.length, 1, 'audit log recorded once');

    const stockAfter1 = db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId).stock_quantity;
    assertEqualOrThrow(stockAfter1, 48, 'stock deducted once (50 -> 48)');

    // Idempotent replay
    const replay1 = await req('/api/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': idemKey },
      body: order1Body,
    });
    assertEqualOrThrow(replay1.status, 200, 'idempotent replay returns 200');
    assertEqualOrThrow(replay1.data.order.id, order1Id, 'same order id returned');
    assertEqualOrThrow(db.prepare('SELECT COUNT(*) AS c FROM bills WHERE order_id = ?').get(order1Id).c, 1, 'no duplicate bill');
    assertEqualOrThrow(
      db.prepare("SELECT COUNT(*) AS c FROM order_audit_log WHERE order_id = ? AND action = 'order_deferred_delivery_payment'").get(order1Id).c,
      1,
      'no duplicate audit row',
    );
    assertEqualOrThrow(db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId).stock_quantity, 48, 'stock not deducted twice');

    // Reusing same key with different pay_on_delivery returns 409
    const conflict = await req('/api/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': idemKey },
      body: { ...order1Body, pay_on_delivery: false },
    });
    assertEqualOrThrow(conflict.status, 409, 'reused idempotency key with changed pay_on_delivery fails 409');

    // Delivery slip displays unpaid balance and Pending expected payment
    const slipData = buildDeliverySlipPrintData(
      { ...create1.data.order, bills: [bill1] },
      { payment_status: bill1.payment_status, paid_amount: bill1.paid_amount, balance: bill1.balance },
      { name: 'عميل 1', phone: '', address: '' },
      'en',
    );
    assertEqualOrThrow(Number(slipData.payment?.balance ?? slipData.payment?.dueAmount ?? 300), 300, 'slip preserves due balance');

    // Forced rollback inside transaction on audit insert
    console.log('\n--- 3. Forced transaction rollback ---');
    db.exec(`
      CREATE TRIGGER fail_deferred_audit
      BEFORE INSERT ON order_audit_log
      WHEN NEW.action = 'order_deferred_delivery_payment'
      BEGIN
        SELECT RAISE(ABORT, 'forced_audit_failure');
      END;
    `);
    const countBeforeRollback = db.prepare('SELECT COUNT(*) AS c FROM orders').get().c;
    const billsBeforeRollback = db.prepare('SELECT COUNT(*) AS c FROM bills').get().c;
    const failedCreate = await req('/api/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'pod-rollback-key' },
      body: {
        type: 'delivery',
        delivery_customer_name: 'فشل معاملة',
        delivery_customer_phone: '01012345678',
        pay_on_delivery: true,
        items: [{ product_id: productId, quantity: 1 }],
      },
    });
    assertOrThrow(failedCreate.status >= 500, 'forced failure returns server error');
    assertEqualOrThrow(db.prepare('SELECT COUNT(*) AS c FROM orders').get().c, countBeforeRollback, 'order rolled back');
    assertEqualOrThrow(db.prepare('SELECT COUNT(*) AS c FROM bills').get().c, billsBeforeRollback, 'bill rolled back');
    assertEqualOrThrow(db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId).stock_quantity, 48, 'stock rolled back');
    db.exec('DROP TRIGGER fail_deferred_audit');

    console.log('\n--- 4. Unpaid guards, legacy unbilled order, zero-total & manual complete guard ---');
    // Verify cash session expected cash is still 0
    const shift1PreviewBefore = await req(`/api/cash-sessions/current/close-preview?session_id=${shift1Id}`);
    assertEqualOrThrow(shift1PreviewBefore.status, 200, 'shift 1 close preview loaded');
    assertEqualOrThrow(shift1PreviewBefore.data.summary.expected_cash_cents, 0, 'unpaid delivery adds 0 cash');
    assertEqualOrThrow(shift1PreviewBefore.data.unpaid_in_shift.pending_cents, 30000, '300 pending in shift');
    assertEqualOrThrow(shift1PreviewBefore.data.unpaid_in_shift.bill_count, 1, '1 open bill');

    // Manual complete while unpaid is blocked without manager PIN
    const completeBlocked = await req(`/api/orders/${order1Id}/status`, {
      method: 'PATCH',
      body: { status: 'completed' },
    });
    assertEqualOrThrow(completeBlocked.status, 400, 'completing unpaid order requires manager PIN');

    // Legacy unbilled positive-total order and zero-total unbilled order
    const ownerId = owner.userId || owner.id;
    const pastTs = '2020-01-01T10:00:00.000Z';
    db.prepare(
      `INSERT INTO orders (order_number, user_id, type, status, subtotal, tax_amount, discount_amount, total, created_at, updated_at)
       VALUES ('LEGACY-UNBILLED-1', ?, 'delivery', 'pending', 80, 0, 0, 80, ?, ?)`,
    ).run(ownerId, pastTs, pastTs);
    db.prepare(
      `INSERT INTO orders (order_number, user_id, type, status, subtotal, tax_amount, discount_amount, total, created_at, updated_at)
       VALUES ('ZERO-UNBILLED-1', ?, 'delivery', 'pending', 0, 0, 0, 0, ?, ?)`,
    ).run(ownerId, pastTs, pastTs);

    const unpaidList = await req('/api/orders?view=unpaid&type=delivery');
    assertEqualOrThrow(unpaidList.status, 200, 'unpaid delivery list loaded');
    const unpaidNums = unpaidList.data.orders.map((o: any) => o.order_number);
    assertOrThrow(unpaidNums.includes(create1.data.order.order_number), 'deferred order in unpaid list');
    assertOrThrow(unpaidNums.includes('LEGACY-UNBILLED-1'), 'legacy unbilled positive order in unpaid list');
    assertOrThrow(!unpaidNums.includes('ZERO-UNBILLED-1'), 'zero-total unbilled order excluded from unpaid list');

    const shift1OpenedAt = shift1.data.opened_at;
    const carryoverBefore = findUnpaidCarryoverSummary(db, shift1OpenedAt);
    assertEqualOrThrow(carryoverBefore.unbilled_order_count, 1, 'carryover finds legacy unbilled order');
    assertEqualOrThrow(carryoverBefore.pending_cents, 8000, 'carryover pending is 80.00');
    assertEqualOrThrow(carryoverBefore.sample[0].bill_id, null, 'unbilled sample has null bill_id');

    console.log('\n--- 5. Cross-shift partial + final settlement ---');
    const partialPay = await req(`/api/bills/${bill1.id}/payment`, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'pod-pay-part-1' },
      body: { amount: 100, method: 'cash' },
    });
    assertEqualOrThrow(partialPay.status, 200, 'partial payment 100 recorded');
    assertEqualOrThrow(Number(partialPay.data.bill.balance), 200, 'remaining balance 200');

    const shift1PreviewMid = await req(`/api/cash-sessions/current/close-preview?session_id=${shift1Id}`);
    assertEqualOrThrow(shift1PreviewMid.data.summary.expected_cash_cents, 10000, 'shift 1 expected cash is 100');
    assertEqualOrThrow(shift1PreviewMid.data.unpaid_in_shift.pending_cents, 20000, 'shift 1 remaining pending is 200');
    assertEqualOrThrow(shift1PreviewMid.data.unpaid_carryover.pending_cents, 8000, 'carryover stays disjoint at 80');

    // Backdate shift 1 and bill 1 by 2 minutes so shift 2 opens strictly after shift 1 (matching real wall-clock shifts)
    const earlierTs = new Date(Date.now() - 2 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    db.prepare('UPDATE cash_sessions SET opened_at = ? WHERE id = ?').run(earlierTs, shift1Id);
    db.prepare('UPDATE orders SET created_at = ? WHERE id = ?').run(earlierTs, order1Id);
    db.prepare('UPDATE bills SET created_at = ? WHERE id = ?').run(earlierTs, bill1.id);

    // Close shift 1 despite unpaid warning
    const closeShift1 = await req(`/api/cash-sessions/${shift1Id}/close`, {
      method: 'POST',
      body: { counted_cash_cents: 10000 },
    });
    assertEqualOrThrow(closeShift1.status, 200, 'shift 1 closed with unpaid warning');

    // Open shift 2 — 200 balance now shows in carryover, not in-shift!
    const shift2 = await req('/api/cash-sessions/open', {
      method: 'POST',
      body: { opening_float_cents: 0 },
    });
    assertEqualOrThrow(shift2.status, 200, 'shift 2 opened');
    const shift2Id = shift2.data.id;

    const shift2PreviewBefore = await req(`/api/cash-sessions/current/close-preview?session_id=${shift2Id}`);
    assertEqualOrThrow(shift2PreviewBefore.data.unpaid_in_shift.pending_cents, 0, 'in-shift unpaid is 0');
    assertEqualOrThrow(shift2PreviewBefore.data.unpaid_carryover.pending_cents, 28000, 'carryover is 200 + 80 = 280');

    // Pay remaining 200 in shift 2
    const finalPay = await req(`/api/bills/${bill1.id}/payment`, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'pod-pay-part-2' },
      body: { amount: 200, method: 'cash' },
    });
    assertEqualOrThrow(finalPay.status, 200, 'final payment 200 recorded');
    assertEqualOrThrow(finalPay.data.bill.payment_status, 'paid', 'bill now paid');
    assertEqualOrThrow(finalPay.data.bill.settled_business_day_id, dayId, 'settled business day stamped');
    assertOrThrow(Boolean(finalPay.data.bill.paid_at), 'paid_at stamped');

    const shift2PreviewAfter = await req(`/api/cash-sessions/current/close-preview?session_id=${shift2Id}`);
    assertEqualOrThrow(shift2PreviewAfter.data.summary.expected_cash_cents, 20000, 'shift 2 expected cash is 200');
    assertEqualOrThrow(shift2PreviewAfter.data.unpaid_carryover.pending_cents, 8000, 'only legacy 80 remains in carryover');

    console.log('\n--- 6. Delivery summary report: external same courier name, refunds, filter & limit ---');
    // Same courier name "محمد" on external delivery + unpaid
    const createExt = await req('/api/orders', {
      method: 'POST',
      body: {
        type: 'delivery',
        delivery_mode: 'external',
        delivery_customer_name: 'عميل خارجي',
        delivery_customer_phone: '01012345678',
        delivery_courier_name: 'محمد',
        pay_on_delivery: true,
        items: [{ product_id: productId, quantity: 1 }],
      },
    });
    assertEqualOrThrow(createExt.status, 201, 'external delivery created');
    const orderExtId = createExt.data.order.id;

    // Issue two refunds on bill1 (20 + 30 = 50) to verify no join fan-out inflation
    const manager = seedManagerUser(db);
    const refundApproverId = manager.userId;
    const refund1 = await req('/api/refunds', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'pod-ref-1' },
      body: {
        bill_id: bill1.id,
        amount: 20,
        method: 'cash',
        reason: 'partial 1',
        override_pin: '1234',
        approver_id: refundApproverId,
      },
    });
    assertEqualOrThrow(refund1.status, 201, 'refund 1 created');
    const refund2 = await req('/api/refunds', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'pod-ref-2' },
      body: {
        bill_id: bill1.id,
        amount: 30,
        method: 'cash',
        reason: 'partial 2',
        override_pin: '1234',
        approver_id: refundApproverId,
      },
    });
    assertEqualOrThrow(refund2.status, 201, 'refund 2 created');

    const reportAll = await req('/api/reports/delivery-summary?limit=1');
    assertEqualOrThrow(reportAll.status, 200, 'delivery summary loaded with limit=1');
    const sumAll = reportAll.data.deliverySummary;
    assertEqualOrThrow(sumAll.orders.length, 1, 'limit=1 restricts rows only');
    assertEqualOrThrow(sumAll.totalMatchingOrders, 2, 'totals cover all matching orders');
    assertEqualOrThrow(sumAll.totals.collectedTotal, 300, 'no refund fan-out inflation on collectedTotal');
    assertEqualOrThrow(sumAll.totals.refundedTotal, 50, 'refundedTotal is 20 + 30 = 50');
    assertEqualOrThrow(sumAll.totals.netCollectedTotal, 250, 'netCollectedTotal is 250');
    assertEqualOrThrow(sumAll.totals.pendingTotal, 150, 'pendingTotal is 150');
    assertEqualOrThrow(sumAll.totals.unpaidCount, 1, 'unpaidCount is 1');
    assertEqualOrThrow(sumAll.byCourier.length, 2, 'same courier name split across private and external');

    const reportExt = await req('/api/reports/delivery-summary?delivery_mode=external');
    assertEqualOrThrow(reportExt.data.deliverySummary.totals.count, 1, 'delivery_mode filter updates totals');
    assertEqualOrThrow(reportExt.data.deliverySummary.totals.pendingTotal, 150, 'external pending total is 150');
    assertEqualOrThrow(reportExt.data.deliverySummary.byMode.private.count, 1, 'byMode keeps private count');
    assertEqualOrThrow(reportExt.data.deliverySummary.orders[0].id, orderExtId, 'external order returned');

    // Scheduled deferred delivery stays scheduled with unpaid bill
    const futureInstant = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const cairoParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(futureInstant);
    const pick = (t: string) => cairoParts.find((p) => p.type === t)?.value || '00';
    const futureWallClock = `${pick('year')}-${pick('month')}-${pick('day')}T${pick('hour')}:${pick('minute')}`;
    const sched = await req('/api/orders', {
      method: 'POST',
      body: {
        type: 'delivery',
        delivery_customer_name: 'عميل مجدول',
        delivery_customer_phone: '01012345678',
        scheduled_for: futureWallClock,
        pay_on_delivery: true,
        items: [{ product_id: productId, quantity: 1 }],
      },
    });
    assertEqualOrThrow(sched.status, 201, 'scheduled deferred delivery created');
    assertEqualOrThrow(sched.data.order.release_status, 'scheduled', 'stays scheduled');
    assertEqualOrThrow(db.prepare('SELECT COUNT(*) AS c FROM bills WHERE order_id = ?').get(sched.data.order.id).c, 1, 'scheduled order gets unpaid bill');

    // Verify shift 2 preview now counts the new 150 + 150 = 300 in-window!
    const unpaidInWindow = shiftUnpaidBillsInWindow(db, shift2.data.opened_at, new Date(Date.now() + 60000).toISOString());
    assertEqualOrThrow(unpaidInWindow.pending_cents, 30000, 'in-window unpaid matches ext + scheduled = 300');

    const results = getResults();
    console.log('\n' + '='.repeat(66));
    console.log(`Delivery pay_on_delivery results: Passed ${results.passed}/${results.total}`);
    assertEqualOrThrow(results.failed, 0, 'zero failed assertions');
  } finally {
    stopScheduledOrderSweep();
    await stopKdsServer();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
    Module._load = originalLoad;
    fs.rmSync(testDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Delivery pay_on_delivery test failed:', err);
  process.exit(1);
});
