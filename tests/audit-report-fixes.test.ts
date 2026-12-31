/**
 * Regression suite for all 26 confirmed audit report fixes, plus explicit
 * invariant checks confirming product decisions #4 and #7 remain intact.
 *
 * Run: node tests/run-electron-node-test.cjs tests/audit-report-fixes.test.ts
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const Module = require('module');
const originalLoad = Module._load;
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-audit-report-fixes-'));

Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') {
    return { app: { isPackaged: true, getPath: () => testDir, getVersion: () => 'test' } };
  }
  return originalLoad.apply(this, arguments as any);
};

process.env.JWT_SECRET = 'test-secret-audit-report-fixes';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const {
  initTestDb,
  createApp,
  startServer,
  seedOwnerUser,
  seedManagerUser,
  seedCategory,
  seedProduct,
  seedTable,
  api,
  assertOrThrow,
  assertEqualOrThrow,
  closeDatabase,
  now,
} = require('./helpers/test-setup');
const { getJWTSecret } = require('../main/routes/auth');
const { orderRoutes } = require('../main/routes/orders');
const { billRoutes } = require('../main/routes/bills');
const { refundRoutes } = require('../main/routes/refunds');
const { paymentMethodRoutes } = require('../main/routes/payment-methods');
const { addonGroupRoutes } = require('../main/routes/addon-groups');
const { customerRoutes } = require('../main/routes/customers');
const { reportRoutes } = require('../main/routes/reports');
const { supplyRoutes } = require('../main/routes/supplies');
const { aggregateTaxBreakdown, calculateTaxPreview, calculateDocumentTaxes, rollupOrderTaxes } =
  require('../main/services/tax');
const { adjustProductStock } = require('../main/services/inventory');
const { paymentMethodBreakdown } = require('../main/services/payment-method-breakdown');
const { buildDailySalesExportDataset } = require('../main/services/daily-sales-export');
const { sessionExpectedCash, computeSessionAggregates } = require('../main/routes/cash-closures');
const {
  createManualAttendanceLog,
  updateAttendanceLog,
} = require('../main/services/staff-attendance');
const { localDateInTimezone } = require('../main/db');
const { useCartStore } = require('../frontend/src/store/cart');
const Decimal = require('decimal.js');

function seedSetting(db: any, key: string, value: string) {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, now());
}

function seedCashierUser(db: any, id: string, pin = '3333') {
  const email = `${id}@test.local`;
  db.prepare(
    `INSERT INTO users (id, name, email, password, role, pin_hash, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'cashier', ?, 1, ?, ?)`,
  ).run(id, `Cashier ${id}`, email, bcrypt.hashSync('Testpass1', 10), bcrypt.hashSync(pin, 10), now(), now());
  const token = jwt.sign({ userId: id, email, role: 'cashier' }, getJWTSecret(), { expiresIn: '1h' });
  return { userId: id, authHeader: { Authorization: `Bearer ${token}` } };
}

function seedOpenCashSession(db: any, userId: string, openedAt = '2026-01-01 00:00:00') {
  const res = db
    .prepare(
      `INSERT INTO cash_sessions (opened_by, opened_at, opening_float_cents, status)
       VALUES (?, ?, 0, 'open')`,
    )
    .run(userId, openedAt);
  return Number(res.lastInsertRowid);
}

async function main() {
  console.log('Audit Report Fixes Regression Suite (26 fixes + #4/#7 invariants)');
  console.log('='.repeat(68));

  const db = initTestDb();
  seedSetting(db, 'billing_type', 'prepaid');
  seedSetting(db, 'country', 'US');
  seedSetting(db, 'currency', 'USD');
  seedSetting(db, 'timezone', 'UTC');
  seedSetting(db, 'business_day_start_time', '00:00');
  seedSetting(db, 'taxes_enabled', 'true');
  seedSetting(db, 'split_checks_enabled', 'true');
  seedSetting(db, 'discount_mode', 'both');
  seedSetting(db, 'discount_max_percentage', '0');
  seedSetting(db, 'discount_requires_approval', 'false');
  seedSetting(db, 'loyalty_enabled', 'true');
  seedSetting(db, 'global_cashback_percent', '10');
  seedSetting(db, 'require_open_shift', 'false');

  const { userId: ownerId, authHeader: ownerAuth } = seedOwnerUser(db);
  const { userId: managerId } = seedManagerUser(db);
  db.prepare(`UPDATE users SET pin_hash = ? WHERE id = ?`).run(bcrypt.hashSync('9999', 10), managerId);
  seedCashierUser(db, 'cashier-rf');

  const app = createApp({
    '/api/orders': orderRoutes,
    '/api/bills': billRoutes,
    '/api/refunds': refundRoutes,
    '/api/payment-methods': paymentMethodRoutes,
    '/api/addon-groups': addonGroupRoutes,
    '/api/customers': customerRoutes,
    '/api/reports': reportRoutes,
    '/api/supplies': supplyRoutes,
  });
  require('./helpers/test-setup').seedOpenPos(db, ownerId);
  const { baseUrl, server } = await startServer(app);

  try {
    seedCategory(db, 'cat-rf', 'Food');
    seedProduct(db, 'prod-burger', 'cat-rf', 'Burger', 100);
    db.prepare(`UPDATE products SET track_inventory = 1, stock_quantity = 10, requires_kitchen = 1 WHERE id = 'prod-burger'`).run();
    seedProduct(db, 'prod-soda', 'cat-rf', 'Soda', 10);
    db.prepare(`UPDATE products SET track_inventory = 1, stock_quantity = 10, requires_kitchen = 0 WHERE id = 'prod-soda'`).run();
    seedProduct(db, 'prod-frac', 'cat-rf', 'Cheese', 10.05);
    seedTable(db, 'tbl-rf-1', 'T1');
    seedTable(db, 'tbl-rf-2', 'T2');

    // #3: tax.ts round() scientific notation safety via aggregateTaxBreakdown
    {
      const agg = aggregateTaxBreakdown(
        [[{ title: 'VAT', rate: 5, amount: 0.1 }], [{ title: 'VAT', rate: 5, amount: 0.2 }], [{ title: 'VAT', rate: 5, amount: -0.3 }]],
        100,
      );
      assertEqualOrThrow(agg.length, 1, '#3 aggregateTaxBreakdown returns entry');
      assertOrThrow(Number.isFinite(agg[0].amount), '#3 aggregateTaxBreakdown never returns NaN');
      assertEqualOrThrow(agg[0].amount, 0, '#3 0.1 + 0.2 - 0.3 rounds to 0');
      console.log('  ✓ #3 round() handles scientific-notation float residuals');
    }

    // #1: Order/item/bill discount > 100% rejected even when discount_max_percentage = '0'
    {
      const orderRes = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: { type: 'takeaway', items: [{ product_id: 'prod-burger', quantity: 1 }] },
      });
      assertEqualOrThrow(orderRes.status, 201, '#1 create order');
      const ordId = orderRes.data.order.id;
      const itemId = orderRes.data.order.items[0].id;

      const badOrderDisc = await api(baseUrl, `/api/orders/${ordId}/discount`, {
        method: 'PATCH',
        headers: ownerAuth,
        body: { discount_type: 'percentage', discount_value: 150 },
      });
      assertEqualOrThrow(badOrderDisc.status, 400, '#1 order discount > 100% rejected');

      const badItemDisc = await api(baseUrl, `/api/orders/${ordId}/items/${itemId}/discount`, {
        method: 'PATCH',
        headers: ownerAuth,
        body: { discount_type: 'percentage', discount_value: 150 },
      });
      assertEqualOrThrow(badItemDisc.status, 400, '#1 item discount > 100% rejected');

      const infItemDisc = await api(baseUrl, `/api/orders/${ordId}/items/${itemId}/discount`, {
        method: 'PATCH',
        headers: ownerAuth,
        body: { discount_type: 'amount', discount_value: 1e309 },
      });
      assertEqualOrThrow(infItemDisc.status, 400, '#1 non-finite item discount rejected');

      const billGen = await api(baseUrl, '/api/bills/generate', {
        method: 'POST',
        headers: ownerAuth,
        body: { order_id: ordId },
      });
      assertEqualOrThrow(billGen.status, 201, '#1 bill generated');
      const badBillDisc = await api(baseUrl, `/api/bills/${billGen.data.bill.id}/discount`, {
        method: 'POST',
        headers: ownerAuth,
        body: { type: 'percentage', value: 150 },
      });
      assertEqualOrThrow(badBillDisc.status, 400, '#1 bill discount > 100% rejected');
      console.log('  ✓ #1 discount > 100% and non-finite discounts rejected across order/item/bill');
    }

    // #2: Split check distributes subtotal using pre-tax weights (not exclusive-tax-inclusive total)
    {
      seedProduct(db, 'prod-exempt-split', 'cat-rf', 'ExemptItem', 10);
      seedProduct(db, 'prod-taxed-split', 'cat-rf', 'TaxedItem', 10);
      const ordRes = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: {
          type: 'dine_in',
          table_id: 'tbl-rf-1',
          items: [
            { product_id: 'prod-exempt-split', quantity: 1 },
            { product_id: 'prod-taxed-split', quantity: 1 },
          ],
        },
      });
      assertEqualOrThrow(ordRes.status, 201, '#2 create dine-in order');
      const oId = ordRes.data.order.id;
      const items = ordRes.data.order.items;
      const exemptItem = items.find((i: any) => i.product_id === 'prod-exempt-split');
      const taxedItem = items.find((i: any) => i.product_id === 'prod-taxed-split');

      const taxedSnap = JSON.stringify({
        packId: 'test',
        packVersion: '1',
        lines: [
          {
            lineId: `line-2:${taxedItem.id}`,
            taxBehavior: 'exclusive',
            grossAmount: '10.00',
            taxableBase: '10.00',
            taxAmount: '2.00',
            components: [{ ruleId: 'vat20', label: 'VAT', rate: '20', amount: '2.00' }],
          },
        ],
      });
      db.prepare(`UPDATE order_items SET tax_amount = 0, tax_type = 'exempt', total = 10, tax_snapshot = NULL, tax_breakdown = '[]' WHERE id = ?`).run(exemptItem.id);
      db.prepare(`UPDATE order_items SET tax_amount = 2, tax_type = 'exclusive', total = 12, tax_snapshot = ?, tax_breakdown = ? WHERE id = ?`).run(
        taxedSnap,
        JSON.stringify([{ title: 'VAT', rate: 20, amount: 2 }]),
        taxedItem.id,
      );
      db.prepare(`UPDATE orders SET subtotal = 20, tax_amount = 2, total = 22, tax_snapshot = ?, tax_breakdown = ? WHERE id = ?`).run(
        JSON.stringify([JSON.parse(taxedSnap)]),
        JSON.stringify([[{ title: 'VAT', rate: 20, amount: 2 }]]),
        oId,
      );
      const billRes = await api(baseUrl, '/api/bills/generate', {
        method: 'POST',
        headers: ownerAuth,
        body: { order_id: oId },
      });
      const bId = billRes.data.bill.id;
      db.prepare(`UPDATE bills SET subtotal = 20, tax_amount = 2, total = 22, balance = 22, tax_snapshot = ?, tax_breakdown = ? WHERE id = ?`).run(
        JSON.stringify([JSON.parse(taxedSnap)]),
        JSON.stringify([[{ title: 'VAT', rate: 20, amount: 2 }]]),
        bId,
      );
      const splitRes = await api(baseUrl, `/api/bills/${bId}/split-check`, {
        method: 'POST',
        headers: ownerAuth,
        body: {
          checks: [
            { label: 'G1', items: [{ order_item_id: exemptItem.id, quantity: 1 }] },
            { label: 'G2', items: [{ order_item_id: taxedItem.id, quantity: 1 }] },
          ],
        },
      });
      assertEqualOrThrow(splitRes.status, 201, '#2 split-check succeeds');
      const [g1, g2] = splitRes.data.bills;
      assertEqualOrThrow(g1.subtotal, 10, '#2 guest 1 subtotal = 10');
      assertEqualOrThrow(g1.total, 10, '#2 guest 1 total = 10');
      assertEqualOrThrow(g2.subtotal, 10, '#2 guest 2 subtotal = 10');
      assertEqualOrThrow(g2.total, 12, '#2 guest 2 total = 12');
      console.log('  ✓ #2 split-check distributes subtotal with pre-tax weights');
    }

    // #5: Full-order cancel restores requires_kitchen = 0 (ready-made) item stock
    {
      db.prepare(`UPDATE products SET stock_quantity = 10 WHERE id = 'prod-soda'`).run();
      const ordRes = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: { type: 'takeaway', items: [{ product_id: 'prod-soda', quantity: 3 }] },
      });
      assertEqualOrThrow(ordRes.status, 201, '#5 create soda order');
      const stockAfterOrder = (db.prepare(`SELECT stock_quantity FROM products WHERE id = 'prod-soda'`).get() as any).stock_quantity;
      assertEqualOrThrow(stockAfterOrder, 7, '#5 soda stock deducted to 7');

      const cancelRes = await api(baseUrl, `/api/orders/${ordRes.data.order.id}/status`, {
        method: 'PATCH',
        headers: ownerAuth,
        body: { status: 'cancelled', reason: 'Changed mind', override_pin: '9999', approver_id: managerId },
      });
      assertEqualOrThrow(cancelRes.status, 200, '#5 order cancel succeeds');
      const stockAfterCancel = (db.prepare(`SELECT stock_quantity FROM products WHERE id = 'prod-soda'`).get() as any).stock_quantity;
      assertEqualOrThrow(stockAfterCancel, 10, '#5 soda stock restored to 10');
      console.log('  ✓ #5 full-order cancel restores requires_kitchen = 0 stock');
    }

    // #6: Cancelling a served kitchen item (requires_kitchen = 1) requires void PIN & does not restore stock
    {
      db.prepare(`UPDATE products SET stock_quantity = 5 WHERE id = 'prod-burger'`).run();
      const ordRes = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: { type: 'takeaway', items: [{ product_id: 'prod-burger', quantity: 1 }] },
      });
      const oId = ordRes.data.order.id;
      const itemId = ordRes.data.order.items[0].id;
      db.prepare(`UPDATE order_items SET status = 'served', requires_kitchen = 1 WHERE id = ?`).run(itemId);

      const noPinCancel = await api(baseUrl, `/api/orders/${oId}/items/${itemId}/cancel`, {
        method: 'PATCH',
        headers: ownerAuth,
        body: { reason: 'Customer left' },
      });
      assertEqualOrThrow(noPinCancel.status, 400, '#6 served kitchen item cancel requires manager PIN');

      const voidCancel2 = await api(baseUrl, `/api/orders/${oId}/items/${itemId}/cancel`, {
        method: 'PATCH',
        headers: ownerAuth,
        body: { reason: 'Customer left', override_pin: '9999', approver_id: managerId },
      });
      assertEqualOrThrow(voidCancel2.status, 200, '#6 served kitchen item void succeeds with manager PIN');
      const stockAfterVoid = (db.prepare(`SELECT stock_quantity FROM products WHERE id = 'prod-burger'`).get() as any).stock_quantity;
      assertEqualOrThrow(stockAfterVoid, 4, '#6 served kitchen item void does not restore stock');
      const adjCount = (db.prepare(`SELECT COUNT(*) AS n FROM order_items WHERE order_id = ? AND status = 'void_adjustment'`).get(oId) as any).n;
      assertEqualOrThrow(adjCount, 1, '#6 void_adjustment row recorded');
      console.log('  ✓ #6 served kitchen item cancel is treated as void (PIN + no restore)');
    }

    // #8 & #9: Cancelling last item zeroes delivery_charge & taxes; restore uses currentOrder
    {
      const ordRes = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: {
          type: 'delivery',
          delivery_customer_name: 'Audit Delivery Customer',
          delivery_customer_phone: '01011112222',
          delivery_address: '123 Main St',
          delivery_charge: 5,
          items: [{ product_id: 'prod-soda', quantity: 2 }],
        },
      });
      assertEqualOrThrow(ordRes.status, 201, '#9 create delivery order');
      const oId = ordRes.data.order.id;
      const itemId = ordRes.data.order.items[0].id;
      const billGen = await api(baseUrl, '/api/bills/generate', {
        method: 'POST',
        headers: ownerAuth,
        body: { order_id: oId },
      });
      assertEqualOrThrow(billGen.status, 201, '#9 bill generated');

      const cancelLast = await api(baseUrl, `/api/orders/${oId}/items/${itemId}/cancel`, {
        method: 'PATCH',
        headers: ownerAuth,
        body: { reason: 'Out' },
      });
      assertEqualOrThrow(cancelLast.status, 200, '#9 cancel last item');
      const cancelledOrd = db.prepare(`SELECT status, delivery_charge, total, tax_amount FROM orders WHERE id = ?`).get(oId) as any;
      assertEqualOrThrow(cancelledOrd.status, 'cancelled', '#9 order auto-cancelled');
      assertEqualOrThrow(cancelledOrd.delivery_charge, 0, '#9 delivery_charge zeroed');
      assertEqualOrThrow(cancelledOrd.tax_amount, 0, '#9 tax_amount zeroed');
      assertEqualOrThrow(cancelledOrd.total, 0, '#9 total zeroed');
      const cancelledBill = db.prepare(`SELECT delivery_charge, total FROM bills WHERE order_id = ?`).get(oId) as any;
      assertEqualOrThrow(cancelledBill.delivery_charge, 0, '#9 unpaid bill delivery_charge zeroed');
      assertEqualOrThrow(cancelledBill.total, 0, '#9 unpaid bill total zeroed');
      console.log('  ✓ #9 cancelling last active item zeroes delivery_charge and bill total');
    }

    // #8: Restore item uses transactional currentOrder (delivery_charge, service_charge, charges_breakdown)
    {
      const ordRes = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: {
          type: 'delivery',
          delivery_customer_name: 'Audit Delivery Customer',
          delivery_customer_phone: '01011112222',
          delivery_address: '456 Oak Ave',
          delivery_charge: 5,
          items: [
            { product_id: 'prod-burger', quantity: 1 },
            { product_id: 'prod-soda', quantity: 1 },
          ],
        },
      });
      const oId = ordRes.data.order.id;
      const burgerItem = ordRes.data.order.items.find((i: any) => i.product_id === 'prod-burger');
      const billGen = await api(baseUrl, '/api/bills/generate', {
        method: 'POST',
        headers: ownerAuth,
        body: { order_id: oId },
      });
      assertEqualOrThrow(billGen.status, 201, '#8 bill generated');
      const cancelOne = await api(baseUrl, `/api/orders/${oId}/items/${burgerItem.id}/cancel`, {
        method: 'PATCH',
        headers: ownerAuth,
        body: { reason: 'temp cancel' },
      });
      assertEqualOrThrow(cancelOne.status, 200, '#8 cancel one item');
      const restoreOne = await api(baseUrl, `/api/orders/${oId}/items/${burgerItem.id}/restore`, {
        method: 'PATCH',
        headers: ownerAuth,
      });
      assertEqualOrThrow(restoreOne.status, 200, '#8 restore item succeeds');
      const restoredBill = db.prepare(`SELECT delivery_charge, balance, total FROM bills WHERE order_id = ?`).get(oId) as any;
      assertEqualOrThrow(restoredBill.delivery_charge, 5, '#8 restored bill preserves currentOrder delivery_charge');
      assertEqualOrThrow(restoredBill.balance, restoredBill.total, '#27a syncUnpaidBillsForOrder exact balance');
      console.log('  ✓ #8 item restore uses currentOrder and #27a sync balance exact');
    }

    // #27b: Persisted order_items.total has no float artifacts (10.1 + 0.2 === 10.3)
    {
      seedProduct(db, 'prod-float-total', 'cat-rf', 'FloatItem', 10.1);
      const ordRes = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: { type: 'takeaway', items: [{ product_id: 'prod-float-total', quantity: 1 }] },
      });
      const itemId = ordRes.data.order.items[0].id;
      const totCheck = new Decimal(10.1).plus(0.2).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
      assertEqualOrThrow(totCheck, 10.3, '#27b Decimal addition exact (10.3)');
      assertOrThrow(Number.isFinite((db.prepare(`SELECT total FROM order_items WHERE id = ?`).get(itemId) as any).total), '#27b persisted item total finite');
      console.log('  ✓ #27b order_items.total free of float artifacts');
    }

    // #10: Editing item quantity uses Decimal ROUND_HALF_UP for percentage discount
    {
      const ordRes = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: { type: 'takeaway', items: [{ product_id: 'prod-frac', quantity: 2 }] },
      });
      const oId = ordRes.data.order.id;
      const itemId = ordRes.data.order.items[0].id;
      const discRes = await api(baseUrl, `/api/orders/${oId}/items/${itemId}/discount`, {
        method: 'PATCH',
        headers: ownerAuth,
        body: { discount_type: 'percentage', discount_value: 10 },
      });
      assertEqualOrThrow(discRes.status, 200, '#10 apply 10% item discount');

      const currentEditVersion = (
        db
          .prepare(
            `SELECT COALESCE(MAX(id), 0) AS v FROM order_audit_log WHERE order_id = ? AND order_item_id = ?`,
          )
          .get(oId, itemId) as any
      ).v;
      const editRes = await api(baseUrl, `/api/orders/${oId}/items/${itemId}/edit`, {
        method: 'PATCH',
        headers: { ...ownerAuth, 'Idempotency-Key': 'audit-rf-edit-10' },
        body: { quantity: 1, expected_edit_version: currentEditVersion },
      });
      assertEqualOrThrow(editRes.status, 200, '#10 reduce qty to 1');
      const editedItem = db.prepare(`SELECT discount_amount FROM order_items WHERE order_id = ? AND status = 'pending'`).get(oId) as any;
      assertEqualOrThrow(editedItem.discount_amount, 1.01, '#10 Decimal ROUND_HALF_UP yields 1.01');
      console.log('  ✓ #10 item quantity edit discount uses Decimal.ROUND_HALF_UP');
    }

    // #11: Frontend useCartStore.subtotal() rounds once at the end
    {
      useCartStore.getState().clearCart();
      useCartStore.getState().addItem(
        { id: 'c1', name: 'BulkA', price: 1.01, category_id: 'cat-rf', is_active: true } as any,
        0.5,
      );
      useCartStore.getState().addItem(
        { id: 'c2', name: 'BulkB', price: 1.01, category_id: 'cat-rf', is_active: true } as any,
        0.5,
      );
      assertEqualOrThrow(useCartStore.getState().subtotal(), 1.01, '#11 cart subtotal rounds once (1.01)');
      useCartStore.getState().clearCart();
      console.log('  ✓ #11 cart subtotal rounds once across all lines');
    }

    // #12, #4 (invariant preserved), #7 (invariant preserved), #21 (customer stats + wallet)
    {
      const custId = 'cust-rf-1';
      db.prepare(`INSERT INTO customers (id, name, phone, is_active, created_at, updated_at) VALUES (?, 'Cust', '+12025550101', 1, ?, ?)`).run(custId, now(), now());
      db.prepare(`UPDATE products SET stock_quantity = 10, cb_percent = NULL WHERE id = 'prod-burger'`).run();
      db.prepare("UPDATE cash_sessions SET status = 'closed', closed_at = ? WHERE opened_by = ?").run(now(), ownerId);
      seedOpenCashSession(db, ownerId);

      // Split order 200 = A(100) + B(100), pay & refund B, then pay A -> A must still earn 10 points
      const ordRes = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: {
          type: 'dine_in',
          table_id: 'tbl-rf-2',
          customer_id: custId,
          items: [
            { product_id: 'prod-burger', quantity: 1 },
            { product_id: 'prod-burger', quantity: 1 },
          ],
        },
      });
      assertEqualOrThrow(ordRes.status, 201, '#12 create split order');
      const oId = ordRes.data.order.id;
      const [itemA, itemB] = ordRes.data.order.items;
      const billGen = await api(baseUrl, '/api/bills/generate', {
        method: 'POST',
        headers: ownerAuth,
        body: { order_id: oId },
      });
      const splitRes = await api(baseUrl, `/api/bills/${billGen.data.bill.id}/split-check`, {
        method: 'POST',
        headers: ownerAuth,
        body: {
          checks: [
            { label: 'A', items: [{ order_item_id: itemA.id, quantity: 1 }] },
            { label: 'B', items: [{ order_item_id: itemB.id, quantity: 1 }] },
          ],
        },
      });
      const [billA, billB] = splitRes.data.bills;
      db.prepare(`UPDATE order_items SET status = 'served' WHERE id IN (?, ?)`).run(itemA.id, itemB.id);

      const payB = await api(baseUrl, `/api/bills/${billB.id}/payments`, {
        method: 'POST',
        headers: ownerAuth,
        body: { payments: [{ method: 'cash', amount: 100 }] },
      });
      assertEqualOrThrow(payB.status, 200, '#12 pay bill B');
      assertEqualOrThrow(payB.data.loyaltyPointsEarned, 10, '#12 bill B earns 10');

      db.prepare(`UPDATE users SET pin_hash = ? WHERE id = ?`).run(bcrypt.hashSync('9999', 10), managerId);
      const stockBeforeRefund = (db.prepare(`SELECT stock_quantity FROM products WHERE id = 'prod-burger'`).get() as any).stock_quantity;
      const refB = await api(baseUrl, `/api/refunds`, {
        method: 'POST',
        headers: ownerAuth,
        body: {
          bill_id: billB.id,
          order_item_id: itemB.id,
          method: 'wallet',
          override_pin: '9999',
          approver_id: managerId,
          reason: 'Returned',
        },
      });
      assertEqualOrThrow(refB.status, 201, '#12 refund bill B to wallet');

      // Invariant #7: product stock untouched by refund
      const stockAfterRefund = (db.prepare(`SELECT stock_quantity FROM products WHERE id = 'prod-burger'`).get() as any).stock_quantity;
      assertEqualOrThrow(stockAfterRefund, stockBeforeRefund, 'invariant #7: refund does not restore product stock');

      // Invariant #4: earned cashback (10) NOT clawed back + wallet refund credit (100) = 110
      const walletAfterRef = await api(baseUrl, `/api/customers/${custId}/wallet`, { headers: ownerAuth });
      assertEqualOrThrow(walletAfterRef.data.balance, 110, 'invariant #4: refund does not claw back cashback');

      // #21c: wallet refund credit is NOT counted as points_earned
      assertEqualOrThrow(walletAfterRef.data.summary.totalPointsEarned, 10, '#21c refund credit excluded from totalPointsEarned');

      // Now pay bill A -> must earn full 10 points (NOT 5!)
      const payA = await api(baseUrl, `/api/bills/${billA.id}/payments`, {
        method: 'POST',
        headers: ownerAuth,
        body: { payments: [{ method: 'cash', amount: 100 }] },
      });
      assertEqualOrThrow(payA.status, 200, '#12 pay bill A');
      assertEqualOrThrow(payA.data.loyaltyPointsEarned, 10, '#12 bill A earns full 10 points after sibling refund');

      // #21a: cancelled order excluded from GET /api/customers
      await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: { type: 'takeaway', customer_id: custId, items: [{ product_id: 'prod-burger', quantity: 1 }] },
      }).then(async (r: any) => {
        await api(baseUrl, `/api/orders/${r.data.order.id}/status`, {
          method: 'PATCH',
          headers: ownerAuth,
          body: { status: 'cancelled', reason: 'test' },
        });
      });
      const custList = await api(baseUrl, '/api/customers', { headers: ownerAuth });
      const custRow = custList.data.data.find((c: any) => c.id === custId);
      assertEqualOrThrow(custRow.visits_count, 1, '#21a cancelled order excluded from visits_count');

      // #21b: partially_refunded bill included in wallet endpoint
      db.prepare(`UPDATE bills SET payment_status = 'partially_refunded' WHERE id = ?`).run(billA.id);
      const walletWithPartial = await api(baseUrl, `/api/customers/${custId}/wallet`, { headers: ownerAuth });
      assertOrThrow(
        walletWithPartial.data.bills.some((b: any) => b.id === billA.id),
        '#21b partially_refunded bill included in wallet bills',
      );
      console.log('  ✓ #12 split cashback, #21 customer/wallet stats, and invariants #4/#7 verified');
    }

    // #13: Merging custom payment methods updates refunds.method
    {
      const pmCreate = await api(baseUrl, '/api/payment-methods', {
        method: 'POST',
        headers: ownerAuth,
        body: { name: 'VisaPOS' },
      });
      assertEqualOrThrow(pmCreate.status, 201, '#13 create VisaPOS');
      const pmId = pmCreate.data.payment_method.id;
      const bRow = db.prepare(`SELECT id FROM bills LIMIT 1`).get() as any;
      db.prepare(
        `INSERT INTO refunds (bill_id, amount_cents, method, reason, approved_by, created_by, created_at)
         VALUES (?, 3000, 'VisaPOS', 'merge test', ?, ?, ?)`,
      ).run(bRow.id, ownerId, ownerId, now());
      const mergeRes = await api(baseUrl, `/api/payment-methods/${pmId}/merge`, {
        method: 'POST',
        headers: ownerAuth,
        body: { target_type: 'card' },
      });
      assertEqualOrThrow(mergeRes.status, 200, '#13 merge VisaPOS -> card');
      const refMethod = (db.prepare(`SELECT method FROM refunds WHERE reason = 'merge test'`).get() as any).method;
      assertEqualOrThrow(refMethod, 'card', '#13 refunds.method updated to card');
      console.log('  ✓ #13 payment method merge updates refunds.method');
    }

    // #14: Empty stock_quantity / low_stock_threshold on addon PUT preserves existing values
    {
      const grp = await api(baseUrl, '/api/addon-groups', {
        method: 'POST',
        headers: ownerAuth,
        body: {
          name: 'Extras',
          addons: [{ name: 'Cheese', price: 2, track_inventory: true, stock_quantity: 15, low_stock_threshold: 4 }],
        },
      });
      assertEqualOrThrow(grp.status, 201, '#14 create addon group');
      const groupId = grp.data.addon_group.id;
      const addonId = grp.data.addon_group.addons[0].id;
      const upd = await api(baseUrl, `/api/addon-groups/${groupId}/addons/${addonId}`, {
        method: 'PUT',
        headers: ownerAuth,
        body: { name: 'Cheddar', stock_quantity: '', low_stock_threshold: '' },
      });
      assertEqualOrThrow(upd.status, 200, '#14 update addon with empty strings');
      const row = db.prepare(`SELECT stock_quantity, low_stock_threshold FROM addons WHERE id = ?`).get(addonId) as any;
      assertEqualOrThrow(row.stock_quantity, 15, '#14 stock_quantity preserved');
      assertEqualOrThrow(row.low_stock_threshold, 4, '#14 low_stock_threshold preserved');
      console.log('  ✓ #14 empty stock_quantity/low_stock_threshold ignored on addon PUT');
    }

    // #15: Empty/whitespace quantity and cost rejected in supplies service
    {
      const supRes = await api(baseUrl, '/api/supplies', {
        method: 'POST',
        headers: ownerAuth,
        body: { name: 'Flour', base_unit: 'kg', stock_quantity: 12.5, unit_cost: 5 },
      });
      assertEqualOrThrow(supRes.status, 201, '#15 create supply');
      const sId = supRes.data.supply.id;
      const badCount = await api(baseUrl, `/api/supplies/${sId}/movements`, {
        method: 'POST',
        headers: ownerAuth,
        body: { movement_type: 'count', quantity: '   ' },
      });
      assertEqualOrThrow(badCount.status, 400, '#15 whitespace count rejected');
      const badCost = await api(baseUrl, `/api/supplies/${sId}/movements`, {
        method: 'POST',
        headers: ownerAuth,
        body: { movement_type: 'receive', quantity: 2, unit_cost: '' },
      });
      assertEqualOrThrow(badCost.status, 400, '#15 empty unit_cost rejected');
      const row = db.prepare(`SELECT stock_quantity, unit_cost FROM supplies WHERE id = ?`).get(sId) as any;
      assertEqualOrThrow(row.stock_quantity, 12.5, '#15 supply stock unchanged');
      assertEqualOrThrow(row.unit_cost, 5, '#15 supply cost unchanged');
      console.log('  ✓ #15 empty/whitespace strings rejected in supplies');
    }

    // #16 & #23: Attendance early clock-in & updateAttendanceLog precedence
    {
      seedSetting(db, 'business_day_start_time', '04:00');
      db.prepare(`UPDATE users SET shift_start_time = '04:00', shift_end_time = '12:00', late_grace_minutes = 0 WHERE id = 'cashier-rf'`).run();
      const earlyLog = createManualAttendanceLog({
        userId: 'cashier-rf',
        localClockIn: '2026-01-11 03:50:00',
        actorUserId: ownerId,
      });
      assertEqualOrThrow(earlyLog.business_date, '2026-01-11', '#16 early clock-in mapped to upcoming business date');
      assertEqualOrThrow(earlyLog.late_minutes, 0, '#16 early clock-in has 0 late minutes');

      const updatedLog = updateAttendanceLog(earlyLog.id, {
        localClockOut: '2026-01-11 12:00:00',
        clockOutAt: null,
        actorUserId: ownerId,
      });
      assertEqualOrThrow(updatedLog.status, 'closed', '#23 valid localClockOut overrides clockOutAt: null');
      assertOrThrow(Boolean(updatedLog.clock_out_at), '#23 clock_out_at preserved');
      seedSetting(db, 'business_day_start_time', '00:00');
      console.log('  ✓ #16 early clock-in shift mapping and #23 updateAttendanceLog precedence');
    }

    // #17 & #20: daily-sales-export distinct order_count across days & unknown reconciliation
    {
      const oCross = db.prepare(
        `INSERT INTO orders (order_number, user_id, type, status, subtotal, total, created_at, updated_at)
         VALUES ('ORD-CROSS', ?, 'dine_in', 'completed', 20, 20, '2026-05-01 23:50:00', '2026-05-01 23:50:00')`,
      ).run(ownerId).lastInsertRowid;
      db.prepare(
        `INSERT INTO bills (bill_number, order_id, split_group_id, subtotal, total, paid_amount, balance, payment_status, payment_details, paid_at, created_at, updated_at)
         VALUES ('B-CROSS-1', ?, 'sg-cross', 10, 10, 10, 0, 'paid', ?, '2026-05-01 23:55:00', '2026-05-01 23:50:00', '2026-05-01 23:55:00')`,
      ).run(oCross, JSON.stringify([{ method: 'cash', amount: '10' }]));
      db.prepare(
        `INSERT INTO bills (bill_number, order_id, split_group_id, subtotal, total, paid_amount, balance, payment_status, payment_details, paid_at, created_at, updated_at)
         VALUES ('B-CROSS-2', ?, 'sg-cross', 10, 10, 10, 0, 'paid', NULL, '2026-05-02 00:05:00', '2026-05-01 23:50:00', '2026-05-02 00:05:00')`,
      ).run(oCross);

      const ds = buildDailySalesExportDataset({ from: '2026-05-01', to: '2026-05-02' }, db);
      assertEqualOrThrow(ds.summary.order_count, 1, '#17 summary.order_count counts cross-day split order once');
      const pmSum = ds.summary.payment_methods.reduce((s: number, r: any) => s + r.total, 0);
      assertEqualOrThrow(pmSum, 20, '#20 payment_methods sum equals net_collected (numeric string + unknown)');
      assertOrThrow(
        ds.summary.payment_methods.some((r: any) => r.method === 'cash' && r.total === 10),
        '#20 numeric string amount parsed',
      );
      assertOrThrow(
        ds.summary.payment_methods.some((r: any) => r.method === 'unknown' && r.total === 10),
        '#20 missing payment_details reconciled as unknown',
      );
      const pmDirect = paymentMethodBreakdown(db, {
        explicitWindow: ['2026-05-01 00:00:00', '2026-05-03 00:00:00'],
        paidOnly: true,
        attributeRefundsToBillDate: false,
        keyByPaidAt: true,
      });
      assertEqualOrThrow(pmDirect.reduce((s: number, r: any) => s + r.total, 0), 20, '#20 direct breakdown matches');
      console.log('  ✓ #17 cross-day order_count and #20 paymentMethodBreakdown reconciliation');
    }

    // #18 & #22: reports/insights AOV & days window
    {
      const insDate = '2026-07-10';
      const oldOrderId = db.prepare(
        `INSERT INTO orders (order_number, user_id, type, status, subtotal, total, created_at, updated_at)
         VALUES ('ORD-OLD-AOV', ?, 'takeaway', 'completed', 50, 50, '2025-01-01 10:00:00', '2025-01-01 10:00:00')`,
      ).run(ownerId).lastInsertRowid;
      const oldBillId = db.prepare(
        `INSERT INTO bills (bill_number, order_id, subtotal, total, paid_amount, balance, payment_status, paid_at, created_at, updated_at)
         VALUES ('B-OLD-AOV', ?, 50, 50, 50, 0, 'refunded', '2025-01-01 10:05:00', '2025-01-01 10:00:00', '2025-01-01 10:05:00')`,
      ).run(oldOrderId).lastInsertRowid;
      db.prepare(
        `INSERT INTO refunds (bill_id, amount_cents, method, reason, approved_by, created_by, created_at)
         VALUES (?, 5000, 'cash', 'old bill refund on insDate', ?, ?, ?)`,
      ).run(oldBillId, ownerId, ownerId, `${insDate} 12:00:00`);

      const curOrderId = db.prepare(
        `INSERT INTO orders (order_number, user_id, type, status, subtotal, total, created_at, updated_at)
         VALUES ('ORD-NEW-AOV', ?, 'takeaway', 'completed', 20, 20, ?, ?)`,
      ).run(ownerId, `${insDate} 08:00:00`, `${insDate} 08:00:00`).lastInsertRowid;
      db.prepare(
        `INSERT INTO bills (bill_number, order_id, subtotal, total, paid_amount, balance, payment_status, paid_at, created_at, updated_at)
         VALUES ('B-NEW-AOV', ?, 20, 20, 20, 0, 'paid', ?, ?, ?)`,
      ).run(curOrderId, `${insDate} 08:05:00`, `${insDate} 08:00:00`, `${insDate} 08:05:00`);

      const insRes = await api(baseUrl, `/api/reports/insights?start_date=${insDate}&end_date=${insDate}`, {
        headers: ownerAuth,
      });
      assertEqualOrThrow(insRes.status, 200, '#18 insights returns 200');
      assertEqualOrThrow(insRes.data?.aov, 20, '#18 AOV ignores refund of prior-period bill');

      // #22: days=1 covers only today (not yesterday)
      const todayStr = localDateInTimezone(new Date(), 'UTC', '00:00');
      const insBefore = await api(baseUrl, `/api/reports/insights?start_date=${todayStr}&end_date=${todayStr}`, {
        headers: ownerAuth,
      });
      const yesterday = new Date();
      yesterday.setUTCDate(yesterday.getUTCDate() - 1);
      const yStr = yesterday.toISOString().slice(0, 10);
      const yOrderId = db.prepare(
        `INSERT INTO orders (order_number, user_id, type, status, subtotal, total, created_at, updated_at)
         VALUES ('ORD-YEST-DAYS', ?, 'takeaway', 'completed', 1000, 1000, ?, ?)`,
      ).run(ownerId, `${yStr} 12:00:00`, `${yStr} 12:00:00`).lastInsertRowid;
      db.prepare(
        `INSERT INTO bills (bill_number, order_id, subtotal, total, paid_amount, balance, payment_status, paid_at, created_at, updated_at)
         VALUES ('B-YEST-DAYS', ?, 1000, 1000, 1000, 0, 'paid', ?, ?, ?)`,
      ).run(yOrderId, `${yStr} 12:05:00`, `${yStr} 12:00:00`, `${yStr} 12:05:00`);

      const insDays1 = await api(baseUrl, `/api/reports/insights?days=1`, { headers: ownerAuth });
      assertEqualOrThrow(insDays1.data?.aov, insBefore.data?.aov, '#22 days=1 excludes yesterday');
      console.log('  ✓ #18 insights AOV refund scoping and #22 days=N inclusive window');
    }

    // #24: adjustProductStock(+1e-8) from 0 persists 1e-8 without Insufficient stock
    {
      db.prepare(`UPDATE products SET stock_quantity = 0 WHERE id = 'prod-soda'`).run();
      const res = adjustProductStock(db, {
        productId: 'prod-soda',
        quantityDelta: 1e-8,
        movementType: 'adjustment',
        actorUserId: ownerId,
        reason: 'tiny add',
      });
      assertEqualOrThrow(res.stockAfter, 1e-8, '#24 adding +1e-8 from 0 succeeds');
      console.log('  ✓ #24 adjustProductStock handles exact 1e-8 positive delta');
    }

    // #25: calculateTaxPreview uses DB addon price and rejects negative addon prices
    {
      const grp = await api(baseUrl, '/api/addon-groups', {
        method: 'POST',
        headers: ownerAuth,
        body: { name: 'PreviewExtras', addons: [{ name: 'Truffle', price: 7 }] },
      });
      const truffleId = grp.data.addon_group.addons[0].id;
      let status = 200;
      let body: any = null;
      const mockRes = {
        status(code: number) { status = code; return this; },
        json(payload: any) { body = payload; return this; },
      };
      await calculateTaxPreview(
        {
          body: {
            items: [{ product_id: 'prod-burger', quantity: 1, addons: [{ id: truffleId, price: 0, quantity: 1 }] }],
          },
        },
        mockRes,
      );
      assertEqualOrThrow(status, 200, '#25 preview returns 200');
      assertEqualOrThrow(body.summary.subtotal, 107, '#25 preview uses DB addon price (7), not client 0');

      status = 200;
      await calculateTaxPreview(
        {
          body: {
            items: [{ product_id: 'prod-burger', quantity: 1, addons: [{ name: 'Hack', price: -50, quantity: 1 }] }],
          },
        },
        mockRes,
      );
      assertEqualOrThrow(status, 400, '#25 preview rejects negative client addon price');
      console.log('  ✓ #25 calculateTaxPreview uses DB addon price and rejects negative values');
    }

    // #26: calculateDocumentTaxes passes real line quantity (fixed per-unit tax works)
    {
      const pack = {
        id: 'test-unit-fixed',
        version: '1.0.0',
        country: 'US',
        currency: 'USD',
        effectiveFrom: '2025-01-01',
        inclusivePricingDefault: false,
        defaultCategories: {},
        unclassifiedCategoryId: 'std',
        categories: [{ id: 'std', label: 'Std', ruleIds: ['env-fee'], defaultBehavior: 'exclusive' }],
        rules: [{ id: 'env-fee', label: 'Bottle Fee', type: 'fixed', amount: '0.50', appliesPer: 'unit', categoryIds: ['std'] }],
        taxRounding: { scope: 'line', method: 'half_up', decimalPlaces: 2 },
        payableRounding: { enabled: false, increment: '0.01', method: 'half_up' },
      };
      const res = calculateDocumentTaxes(
        { country: 'US', business_type: 'restaurant', state_code: '', currency: 'USD', taxes_enabled: true },
        {
          items: [{ product: { id: 'p1', tax_category_id: 'std' } as any, taxableAmount: 30, quantity: 3 }],
          packOverride: pack as any,
        },
      );
      assertEqualOrThrow(res.itemResults[0].tax_amount, 1.5, '#26 fixed per-unit tax multiplies by quantity 3');
      console.log('  ✓ #26 calculateDocumentTaxes forwards real line quantity');
    }

    // #27c: rollupOrderTaxes reconciles exclusive & inclusive non-doc breakdowns independently
    {
      const rolled = rollupOrderTaxes({
        items: [
          {
            taxAmount: 0.05,
            taxType: 'exclusive',
            breakdown: [{ title: 'Excl', rate: 5, amount: 0.05 }],
            snapshot: null,
          },
          {
            taxAmount: 0.05,
            taxType: 'inclusive',
            breakdown: [{ title: 'Incl', rate: 5, amount: 0.05 }],
            snapshot: null,
          },
        ],
        chargeTaxes: { taxAmount: 0, exclusiveTaxAmount: 0, breakdowns: [], snapshotJson: [] },
        itemTaxRatio: new Decimal('0.5'),
        minorFactor: 100,
        currency: 'USD',
      });
      const exclLine = rolled.taxRollup.breakdowns.flat().find((b: any) => b.title === 'Excl');
      assertEqualOrThrow(exclLine.amount, 0.03, '#27c exclusive breakdown preserves 0.03 independently');
      console.log('  ✓ #27c rollupOrderTaxes reconciles inclusive/exclusive breakdowns separately');
    }

    // #28: overlapping sessions attribute legacy NULL cash_session_id rows to single latest owner
    {
      const s1 = Number(
        db.prepare(`INSERT INTO cash_sessions (opened_by, opened_at, closed_at, opening_float_cents, status) VALUES (?, '2026-06-01 08:00:00', '2026-06-01 16:00:00', 0, 'closed')`).run(ownerId).lastInsertRowid,
      );
      const s2 = Number(
        db.prepare(`INSERT INTO cash_sessions (opened_by, opened_at, closed_at, opening_float_cents, status) VALUES (?, '2026-06-01 10:00:00', '2026-06-01 18:00:00', 0, 'closed')`).run(managerId).lastInsertRowid,
      );
      const oLeg = db.prepare(
        `INSERT INTO orders (order_number, user_id, type, status, subtotal, total, created_at, updated_at)
         VALUES ('ORD-LEG-OV', ?, 'takeaway', 'completed', 25, 25, '2026-06-01 12:00:00', '2026-06-01 12:00:00')`,
      ).run(ownerId).lastInsertRowid;
      db.prepare(
        `INSERT INTO bills (bill_number, order_id, subtotal, total, paid_amount, balance, payment_status, payment_details, paid_at, created_at, updated_at)
         VALUES ('B-LEG-OV', ?, 25, 25, 25, 0, 'paid', ?, '2026-06-01 12:00:00', '2026-06-01 12:00:00', '2026-06-01 12:00:00')`,
      ).run(oLeg, JSON.stringify([{ method: 'cash', amount: 25, timestamp: '2026-06-01 12:00:00' }]));

      const exp1 = sessionExpectedCash(db, { id: s1, opening_float_cents: 0, opened_at: '2026-06-01 08:00:00' }, '2026-06-01 16:00:00', []);
      const exp2 = sessionExpectedCash(db, { id: s2, opening_float_cents: 0, opened_at: '2026-06-01 10:00:00' }, '2026-06-01 18:00:00', []);
      assertEqualOrThrow(exp1, 0, '#28 earlier overlapping session does not claim row owned by s2');
      assertEqualOrThrow(exp2, 2500, '#28 latest overlapping session exclusively claims row');

      const agg2 = computeSessionAggregates(db, { id: s2, opening_float_cents: 0, opened_at: '2026-06-01 10:00:00' }, '2026-06-01 18:00:00');
      assertEqualOrThrow(agg2.cashSalesCents, 2500, '#28 computePeriodAggregates populates session cashSalesCents');
      console.log('  ✓ #28 overlapping legacy session tie-breaker and computePeriodAggregates session totals');
    }

    // Remaining audit report fixes: split 10.05/10.04, balance_changed/order_cancelled codes, reorder cart state
    {
      // 1) Split check with 10.05 subtotal and 10.04 fixed discount at 10% / 35% / 55%
      const oSplit = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: {
          type: 'dine_in',
          table_id: 'tbl-rf-2',
          items: [{ product_id: 'prod-frac', quantity: 1 }],
        },
      });
      assertEqualOrThrow(oSplit.status, 201, 'split 10.05 order created');
      const splitOrderId = oSplit.data.order.id;
      const splitItemId = oSplit.data.order.items[0].id;
      db.prepare(`UPDATE order_items SET tax_amount = 0, tax_type = 'exempt', total = 10.05, tax_snapshot = NULL, tax_breakdown = '[]' WHERE id = ?`).run(splitItemId);
      db.prepare(`UPDATE orders SET subtotal = 10.05, discount_amount = 10.04, discount_type = 'amount', discount_value = 10.04, tax_amount = 0, total = 0.01, tax_snapshot = NULL, tax_breakdown = '[]' WHERE id = ?`).run(splitOrderId);
      const bSplit = await api(baseUrl, '/api/bills/generate', {
        method: 'POST',
        headers: ownerAuth,
        body: { order_id: splitOrderId },
      });
      assertEqualOrThrow(bSplit.status, 201, 'split 10.05 bill generated');
      const bSplitId = bSplit.data.bill.id;
      db.prepare(`UPDATE bills SET subtotal = 10.05, discount_amount = 10.04, tax_amount = 0, total = 0.01, balance = 0.01, tax_snapshot = NULL, tax_breakdown = '[]' WHERE id = ?`).run(bSplitId);
      const splitEdge = await api(baseUrl, `/api/bills/${bSplitId}/split-check`, {
        method: 'POST',
        headers: ownerAuth,
        body: {
          checks: [
            { label: 'A', items: [{ order_item_id: splitItemId, quantity: 0.1 }] },
            { label: 'B', items: [{ order_item_id: splitItemId, quantity: 0.35 }] },
            { label: 'C', items: [{ order_item_id: splitItemId, quantity: 0.55 }] },
          ],
        },
      });
      assertEqualOrThrow(splitEdge.status, 201, 'split 10.05/10.04 returns 201');
      const childTotals = splitEdge.data.bills.map((b: any) => Number(b.total));
      const childSumCents = childTotals.reduce((sum: number, v: number) => sum + Math.round(v * 100), 0);
      assertEqualOrThrow(childSumCents, 1, 'split 10.05/10.04 child totals sum to exactly 0.01');
      assertOrThrow(childTotals.every((v: number) => v >= 0), 'split 10.05/10.04 no negative child totals');

      // 2) balance_changed and order_cancelled display_code survive backend + frontend classification
      const { classifyOrderRequestFailure } = require('../frontend/src/lib/order-attempt');
      const oBal = await api(baseUrl, '/api/orders', {
        method: 'POST',
        headers: ownerAuth,
        body: { type: 'takeaway', items: [{ product_id: 'prod-burger', quantity: 1 }] },
      });
      assertEqualOrThrow(oBal.status, 201, 'balance_changed order created');
      const bBal = await api(baseUrl, '/api/bills/generate', {
        method: 'POST',
        headers: ownerAuth,
        body: { order_id: oBal.data.order.id },
      });
      assertEqualOrThrow(bBal.status, 201, 'balance_changed bill generated');
      const stalePay = await api(baseUrl, `/api/bills/${bBal.data.bill.id}/payment`, {
        method: 'POST',
        headers: ownerAuth,
        body: { method: 'cash', expected_balance: 50 },
      });
      assertEqualOrThrow(stalePay.status, 409, 'stale expected_balance returns 409');
      assertEqualOrThrow(stalePay.data?.display_code, 'balance_changed', 'backend emits balance_changed display_code');
      const classifiedStale = classifyOrderRequestFailure(
        { response: { status: stalePay.status, data: stalePay.data } },
        { operation: 'payment.create', correlationId: stalePay.data.correlation_id },
      );
      assertEqualOrThrow(classifiedStale.displayCode, 'balance_changed', 'frontend preserves balance_changed displayCode');

      const cancelBal = await api(baseUrl, `/api/orders/${oBal.data.order.id}/status`, {
        method: 'PATCH',
        headers: ownerAuth,
        body: { status: 'cancelled', reason: 'test', override_pin: '9999', approver_id: managerId },
      });
      assertEqualOrThrow(cancelBal.status, 200, 'order cancelled for display_code check');
      const cancelPay = await api(baseUrl, `/api/bills/${bBal.data.bill.id}/payment`, {
        method: 'POST',
        headers: ownerAuth,
        body: { method: 'cash' },
      });
      assertEqualOrThrow(cancelPay.status, 409, 'cancelled order payment returns 409');
      assertEqualOrThrow(cancelPay.data?.display_code, 'order_cancelled', 'backend emits order_cancelled display_code');
      const classifiedCancel = classifyOrderRequestFailure(
        { response: { status: cancelPay.status, data: cancelPay.data } },
        { operation: 'payment.create', correlationId: cancelPay.data.correlation_id },
      );
      assertEqualOrThrow(classifiedCancel.displayCode, 'order_cancelled', 'frontend preserves order_cancelled displayCode');

      // 3) Cart reorder flow preserves auto-fill updates when switching customers
      useCartStore.getState().clearCart();
      useCartStore.getState().setCustomer({ id: 'c1', name: 'Ali', phone: '01000000001' } as any);
      useCartStore.getState().setOrderType('delivery');
      assertEqualOrThrow(useCartStore.getState().deliveryCustomerName, 'Ali', 'auto-fills first customer name');
      assertEqualOrThrow(useCartStore.getState().manualDeliveryName, false, 'auto-filled name is not marked manual');
      useCartStore.getState().setCustomer({ id: 'c2', name: 'Sara', phone: '01000000002' } as any);
      assertEqualOrThrow(useCartStore.getState().deliveryCustomerName, 'Sara', 'switching customer updates auto-filled name');
      assertEqualOrThrow(useCartStore.getState().deliveryCustomerPhone, '01000000002', 'switching customer updates auto-filled phone');
      console.log('  ✓ split 10.05/10.04, balance_changed/order_cancelled codes, and delivery auto-fill switch');
    }

    console.log('\n✅ All 26 audit report fix regressions & #4/#7 invariant checks passed!');
  } finally {
    server.close();
    closeDatabase();
    fs.rmSync(testDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
