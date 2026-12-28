const Module = require('module');
const originalLoad = Module._load;
const fs = require('fs');
const os = require('os');
const path = require('path');
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-orders-day-filter-'));
Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') {
    return { app: { isPackaged: true, getPath: () => testDir, getVersion: () => 'test' } };
  }
  return originalLoad.apply(this, arguments as any);
};

process.env.JWT_SECRET = 'test-secret-orders-day-filter';

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { orderRoutes } = require('../main/routes/orders');
const { businessDayRoutes } = require('../main/routes/business-days');
const { getJWTSecret } = require('../main/routes/auth');
const {
  initTestDb,
  createApp,
  startServer,
  seedOwnerUser,
  api,
  assertEqualOrThrow,
  assertOrThrow,
  closeDatabase,
} = require('./helpers/test-setup');

function seedServerUser(db: any): { userId: string; authHeader: Record<string, string> } {
  const userId = 'server-day-filter';
  const email = 'server-day@test.local';
  const passwordHash = bcrypt.hashSync('testpass123', 10);
  const stamp = new Date().toISOString().replace('T', ' ').replace(/\..*$/, '');
  db.prepare(
    `INSERT INTO users (id, name, email, password, role, is_active, created_at, updated_at)
     VALUES (?, 'Server User', ?, ?, 'server', 1, ?, ?)`,
  ).run(userId, email, passwordHash, stamp, stamp);
  const token = jwt.sign({ userId, email, role: 'server' }, getJWTSecret(), { expiresIn: '1h' });
  return { userId, authHeader: { Authorization: `Bearer ${token}` } };
}

async function main() {
  const db = initTestDb();
  const owner = seedOwnerUser(db);
  const serverUser = seedServerUser(db);

  // Configure Cairo timezone (UTC+2 in December) and 04:00 business day start.
  const upsertSetting = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  upsertSetting.run('timezone', 'Africa/Cairo');
  upsertSetting.run('business_day_start_time', '04:00');

  const insertOrder = db.prepare(`
    INSERT INTO orders (order_number, type, status, subtotal, total, user_id, created_at, updated_at)
    VALUES (?, 'takeaway', ?, 100, 100, ?, ?, ?)
  `);
  const createOrder = (
    orderNumber: string,
    status: string,
    createdAt: string,
    userId: string = owner.userId,
  ) => Number(insertOrder.run(orderNumber, status, userId, createdAt, createdAt).lastInsertRowid);

  const insertBill = db.prepare(`
    INSERT INTO bills (
      bill_number, order_id, total, paid_amount, balance, payment_status, paid_at, settled_business_day_id
    ) VALUES (?, ?, 100, ?, ?, ?, ?, ?)
  `);

  // 2026-12-10 in Africa/Cairo with 04:00 start is:
  // [2026-12-10 02:00:00 UTC, 2026-12-11 02:00:00 UTC).
  createOrder('TZ-PREV-DAY', 'completed', '2026-12-10 01:30:00');
  createOrder('TZ-DAY-START', 'completed', '2026-12-10 02:30:00');
  createOrder('TZ-DAY-MID', 'completed', '2026-12-10 15:00:00', owner.userId);
  createOrder('TZ-DAY-LATE', 'cancelled', '2026-12-11 01:45:00', serverUser.userId);
  createOrder('TZ-NEXT-DAY', 'completed', '2026-12-11 02:15:00');

  // Manual business days sharing the exact same closing/opening second.
  const insertDay = db.prepare(`
    INSERT INTO business_days (day_number, status, opened_by, opened_by_name, opened_at, closed_by, closed_by_name, closed_at)
    VALUES (?, 'closed', ?, 'Owner', ?, ?, 'Owner', ?)
  `);
  const day1Id = Number(
    insertDay.run(1, owner.userId, '2026-12-08 08:00:00', owner.userId, '2026-12-09 02:00:00')
      .lastInsertRowid,
  );
  const day2Id = Number(
    insertDay.run(2, owner.userId, '2026-12-09 02:00:00', owner.userId, '2026-12-09 22:00:00')
      .lastInsertRowid,
  );

  const d1PaidId = createOrder('BD-1-PAID', 'completed', '2026-12-08 10:00:00');
  insertBill.run('B-BD1-PAID', d1PaidId, 100, 0, 'paid', '2026-12-08 10:05:00', day1Id);

  const d1CreatedD2SettledId = createOrder('BD-2-SETTLED-CROSS', 'completed', '2026-12-09 01:55:00');
  insertBill.run(
    'B-BD2-CROSS',
    d1CreatedD2SettledId,
    100,
    0,
    'paid',
    '2026-12-09 03:00:00',
    day2Id,
  );

  createOrder('BD-1-SHARED-SEC-CANCELLED', 'cancelled', '2026-12-09 02:00:00');
  createOrder('BD-2-UNPAID', 'pending', '2026-12-09 10:00:00');

  const outsideDayId = createOrder('BD-OUTSIDE', 'completed', '2026-12-09 12:00:00');
  insertBill.run('B-BD-OUTSIDE', outsideDayId, 100, 0, 'paid', '2026-12-09 12:05:00', 0);

  const app = createApp({
    '/api/orders': orderRoutes,
    '/api/business-days': businessDayRoutes,
  });
  const { baseUrl, server } = await startServer(app);

  try {
    // 1. Store timezone + business_day_start date filter.
    const tzRes = await api(baseUrl, '/api/orders?view=all&date=2026-12-10&per_page=50', {
      headers: owner.authHeader,
    });
    assertEqualOrThrow(tzRes.status, 200, 'date filter returns 200');
    const tzNumbers = (tzRes.data.orders || []).map((o: any) => o.order_number).sort();
    assertEqualOrThrow(
      JSON.stringify(tzNumbers),
      JSON.stringify(['TZ-DAY-LATE', 'TZ-DAY-MID', 'TZ-DAY-START']),
      'date filter uses store timezone and business day start time',
    );

    // 2. Non-owner server sees ALL orders of the day (no ownership gating).
    const serverRes = await api(baseUrl, '/api/orders?view=all&date=2026-12-10&per_page=50', {
      headers: serverUser.authHeader,
    });
    assertEqualOrThrow(serverRes.status, 200, 'server user can read filtered day orders');
    assertEqualOrThrow(
      (serverRes.data.orders || []).length,
      3,
      'server user sees orders created by owner and other staff',
    );

    // 3. Pagination with date filter.
    const page1 = await api(baseUrl, '/api/orders?view=all&date=2026-12-10&per_page=2', {
      headers: owner.authHeader,
    });
    assertEqualOrThrow(page1.status, 200, 'page 1 returns 200');
    assertEqualOrThrow(page1.data.orders.length, 2, 'page 1 returns 2 orders');
    assertOrThrow(page1.data.nextCursor != null, 'page 1 returns nextCursor');
    const page2 = await api(
      baseUrl,
      `/api/orders?view=all&date=2026-12-10&per_page=2&before_id=${page1.data.nextCursor}`,
      { headers: owner.authHeader },
    );
    assertEqualOrThrow(page2.status, 200, 'page 2 returns 200');
    assertEqualOrThrow(page2.data.orders.length, 1, 'page 2 returns remaining order');
    assertEqualOrThrow(page2.data.nextCursor ?? null, null, 'page 2 has no nextCursor');

    // 4. Manual business_day_id filter.
    const bd1Res = await api(
      baseUrl,
      `/api/orders?view=all&business_day_id=${day1Id}&per_page=50`,
      { headers: owner.authHeader },
    );
    assertEqualOrThrow(bd1Res.status, 200, 'business_day_id=1 returns 200');
    const bd1Numbers = (bd1Res.data.orders || []).map((o: any) => o.order_number).sort();
    assertEqualOrThrow(
      JSON.stringify(bd1Numbers),
      JSON.stringify(['BD-1-PAID', 'BD-1-SHARED-SEC-CANCELLED']),
      'business day 1 includes paid + shared-second cancelled orders only',
    );

    const bd2Res = await api(
      baseUrl,
      `/api/orders?view=all&business_day_id=${day2Id}&per_page=50`,
      { headers: owner.authHeader },
    );
    assertEqualOrThrow(bd2Res.status, 200, 'business_day_id=2 returns 200');
    const bd2Numbers = (bd2Res.data.orders || []).map((o: any) => o.order_number).sort();
    assertEqualOrThrow(
      JSON.stringify(bd2Numbers),
      JSON.stringify(['BD-2-SETTLED-CROSS', 'BD-2-UNPAID']),
      'business day 2 includes cross-settled + unpaid orders and excludes outside/day-1 orders',
    );

    // 5. Validation & 404.
    assertEqualOrThrow(
      (await api(baseUrl, '/api/orders?date=2026-02-30', { headers: owner.authHeader })).status,
      400,
      'invalid calendar date returns 400',
    );
    assertEqualOrThrow(
      (
        await api(baseUrl, `/api/orders?date=2026-12-10&business_day_id=${day1Id}`, {
          headers: owner.authHeader,
        })
      ).status,
      400,
      'combining date and business_day_id returns 400',
    );
    assertEqualOrThrow(
      (
        await api(baseUrl, '/api/orders?date=2026-12-10&start_date=2026-12-10', {
          headers: owner.authHeader,
        })
      ).status,
      400,
      'combining date and start_date returns 400',
    );
    assertEqualOrThrow(
      (await api(baseUrl, '/api/orders?business_day_id=abc', { headers: owner.authHeader }))
        .status,
      400,
      'non-numeric business_day_id returns 400',
    );
    assertEqualOrThrow(
      (await api(baseUrl, '/api/orders?business_day_id=9999', { headers: owner.authHeader }))
        .status,
      404,
      'missing business_day_id returns 404',
    );

    // 6. Business days list limit param.
    const limitRes = await api(baseUrl, '/api/business-days?limit=1', {
      headers: owner.authHeader,
    });
    assertEqualOrThrow(limitRes.status, 200, 'business-days limit=1 returns 200');
    assertEqualOrThrow((limitRes.data.days || []).length, 1, 'business-days limit=1 returns 1 row');
    assertEqualOrThrow(limitRes.data.days[0].id, day2Id, 'business-days returns newest first');
    assertEqualOrThrow(
      (await api(baseUrl, '/api/business-days?limit=0', { headers: owner.authHeader })).status,
      400,
      'business-days limit=0 returns 400',
    );
    assertEqualOrThrow(
      (await api(baseUrl, '/api/business-days?limit=abc', { headers: owner.authHeader })).status,
      400,
      'business-days limit=abc returns 400',
    );

    console.log('orders-day-filter.test.ts PASSED');
  } finally {
    server.close();
    closeDatabase();
    fs.rmSync(testDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('orders-day-filter.test.ts FAILED:', err);
  process.exit(1);
});
