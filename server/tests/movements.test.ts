import request from 'supertest';
import jwt from 'jsonwebtoken';
import { describe, it, expect, beforeEach } from 'vitest';
import { makeApp, addUser, addProduct, authHeader } from './helpers';

let ctx: ReturnType<typeof makeApp>;
let pid: number;
let adminId: number;
let staffId: number;
let admin: string;
let staff: string;

beforeEach(() => {
  ctx = makeApp();
  adminId = addUser(ctx.db, { email: 'admin@demo.com', role: 'admin' });
  staffId = addUser(ctx.db, { email: 'staff@demo.com', role: 'staff' });
  pid = addProduct(ctx.db, { sku: 'A1', quantity: 5, min: 3 });
  admin = authHeader('admin', adminId);
  staff = authHeader('staff', staffId);
});

const move = (body: object, key?: string, auth: string | null = staff, id: number = pid) => {
  const req = request(ctx.app).post(`/api/products/${id}/movements`);
  if (auth) req.set('Authorization', auth);
  if (key) req.set('Idempotency-Key', key);
  return req.send(body);
};
const stock = (id: number = pid) =>
  (ctx.db.prepare('SELECT quantity FROM products WHERE id = ?').get(id) as { quantity: number }).quantity;
const ledgerRows = () =>
  (ctx.db.prepare('SELECT COUNT(*) AS n FROM stock_movements').get() as { n: number }).n;

describe('POST /products/:id/movements', () => {
  it('IN → 201, quantity_change is positive and quantity_after is correct', async () => {
    const res = await move({ type: 'IN', quantity: 4, reason: 'Stock received' }, 'k1');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ product_id: pid, type: 'IN', quantity_change: 4, quantity_after: 9 });
    expect(res.body).not.toHaveProperty('idempotency_key');
    expect(stock()).toBe(9);
  });

  it('OUT → 201, quantity_change is negative', async () => {
    const res = await move({ type: 'OUT', quantity: 2 }, 'k1');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: 'OUT', quantity_change: -2, quantity_after: 3 });
    expect(stock()).toBe(3);
  });

  it('stock out exceeds available stock → 409 INSUFFICIENT_STOCK with stock and ledger unchanged', async () => {
    const res = await move({ type: 'OUT', quantity: 6 }, 'k1');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'INSUFFICIENT_STOCK' });
    expect(stock()).toBe(5);
    expect(ledgerRows()).toBe(0);
  });

  it('missing Idempotency-Key header → 400', async () => {
    const res = await move({ type: 'IN', quantity: 1 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'VALIDATION' });
  });

  it('duplicate key → 200, returns the existing movement and applies the change once', async () => {
    const first = await move({ type: 'OUT', quantity: 2 }, 'dup');
    const again = await move({ type: 'OUT', quantity: 2 }, 'dup');
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(stock()).toBe(3);
    expect(ledgerRows()).toBe(1);
  });

  it('reusing a key for a different product → 409 CONFLICT', async () => {
    const other = addProduct(ctx.db, { sku: 'B2', quantity: 5 });
    await move({ type: 'IN', quantity: 1 }, 'same');
    const res = await move({ type: 'IN', quantity: 1 }, 'same', staff, other);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'CONFLICT' });
  });

  it('product does not exist → 404', async () => {
    const res = await move({ type: 'IN', quantity: 1 }, 'k1', staff, 999);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'NOT_FOUND' });
  });

  it('product is inactive → 404', async () => {
    const hidden = addProduct(ctx.db, { sku: 'H1', quantity: 5, isActive: 0 });
    const res = await move({ type: 'IN', quantity: 1 }, 'k1', staff, hidden);
    expect(res.status).toBe(404);
  });

  it('missing token → 401', async () => {
    const res = await move({ type: 'IN', quantity: 1 }, 'k1', null);
    expect(res.status).toBe(401);
  });

  it('created_by comes from the token and ignores the body value', async () => {
    const res = await move({ type: 'IN', quantity: 1, created_by: 999 }, 'k1');
    expect(res.status).toBe(201);
    expect(res.body.created_by).toBe(staffId);
  });

  it('invalid IN quantity (zero, negative, decimal, or string) → 400', async () => {
    for (const [i, q] of [0, -1, 1.5, '3'].entries()) {
      const res = await move({ type: 'IN', quantity: q }, `bad${i}`);
      expect(res.status).toBe(400);
    }
    expect(ledgerRows()).toBe(0);
  });

  it('unknown type → 400', async () => {
    const res = await move({ type: 'DELETE', quantity: 1 }, 'k1');
    expect(res.status).toBe(400);
  });

  it('staff submits ADJUST → 403', async () => {
    const res = await move({ type: 'ADJUST', quantity: 1, reason: 'Inventory count' }, 'k1');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'FORBIDDEN' });
  });

  it('admin ADJUST increase → 201', async () => {
    const res = await move({ type: 'ADJUST', quantity: 3, reason: 'Inventory surplus' }, 'k1', admin);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: 'ADJUST', quantity_change: 3, quantity_after: 8 });
  });

  it('admin ADJUST decrease that would make stock < 0 → 409', async () => {
    const res = await move({ type: 'ADJUST', quantity: -6, reason: 'Inventory shortage' }, 'k1', admin);
    expect(res.status).toBe(409);
    expect(stock()).toBe(5);
  });

  it('ADJUST missing reason → 400', async () => {
    const res = await move({ type: 'ADJUST', quantity: 1 }, 'k1', admin);
    expect(res.status).toBe(400);
  });

  it('ADJUST quantity = 0 → 400', async () => {
    const res = await move({ type: 'ADJUST', quantity: 0, reason: 'x' }, 'k1', admin);
    expect(res.status).toBe(400);
  });

  it('10 concurrent requests to stock out 1: only 5 succeed and stock reaches 0', async () => {
    const rs = await Promise.all(
      Array.from({ length: 10 }, (_, i) => move({ type: 'OUT', quantity: 1 }, `c${i}`)),
    );
    expect(rs.filter((r) => r.status === 201)).toHaveLength(5);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(5);
    expect(stock()).toBe(0);
  });

  it('reconciliation: SUM(quantity_change) equals products.quantity', async () => {
    const p2 = addProduct(ctx.db, { sku: 'B2', quantity: 0 }); 
    await move({ type: 'IN', quantity: 10 }, 'r1', staff, p2);
    await move({ type: 'OUT', quantity: 3 }, 'r2', staff, p2);
    await move({ type: 'ADJUST', quantity: -2, reason: 'Inventory discrepancy' }, 'r3', admin, p2);
    await move({ type: 'ADJUST', quantity: 1, reason: 'Inventory discrepancy' }, 'r4', admin, p2);
    await move({ type: 'OUT', quantity: 99 }, 'r5', staff, p2); 
    const sum = ctx.db
      .prepare('SELECT SUM(quantity_change) AS s FROM stock_movements WHERE product_id = ?')
      .get(p2) as { s: number };
    expect(stock(p2)).toBe(6);
    expect(sum.s).toBe(6);
  });
});

describe('GET movements', () => {
  it('/products/:id/movements: newest first with pagination', async () => {
    await move({ type: 'IN', quantity: 1 }, 'g1');
    await move({ type: 'IN', quantity: 2 }, 'g2');
    await move({ type: 'IN', quantity: 3 }, 'g3');

    const p1 = await request(ctx.app).get(`/api/products/${pid}/movements?limit=2`).set('Authorization', staff);
    expect(p1.status).toBe(200);
    expect(p1.body.total).toBe(3);
    expect(p1.body.page).toBe(1);
    expect(p1.body.items).toHaveLength(2);
    expect(p1.body.items[0].quantity_change).toBe(3);

    const p2 = await request(ctx.app).get(`/api/products/${pid}/movements?limit=2&page=2`).set('Authorization', staff);
    expect(p2.body.items).toHaveLength(1);
  });

  it('/products/:id/movements: missing product → 404', async () => {
    const res = await request(ctx.app).get('/api/products/999/movements').set('Authorization', staff);
    expect(res.status).toBe(404);
  });

  it('/movements: filter by type', async () => {
    await move({ type: 'IN', quantity: 1 }, 'g1');
    await move({ type: 'OUT', quantity: 1 }, 'g2');
    await move({ type: 'IN', quantity: 2 }, 'g3');
    const res = await request(ctx.app).get('/api/movements?type=OUT').set('Authorization', staff);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].type).toBe('OUT');
  });

  it('/movements: filter by date range (inclusive)', async () => {
    await move({ type: 'IN', quantity: 1 }, 'g1');
    await move({ type: 'IN', quantity: 1 }, 'g2');
    const old = await request(ctx.app).get('/api/movements?from=2000-01-01&to=2000-01-02').set('Authorization', staff);
    expect(old.body.total).toBe(0);
    const all = await request(ctx.app).get('/api/movements?from=2000-01-01&to=2999-12-31').set('Authorization', staff);
    expect(all.body.total).toBe(2);
  });

  it('/movements: invalid parameters → 400', async () => {
    for (const q of ['from=today', 'from=2026-02-31', 'type=XYZ', 'from=2026-12-01&to=2026-01-01', 'page=0']) {
      const res = await request(ctx.app).get(`/api/movements?${q}`).set('Authorization', staff);
      expect(res.status).toBe(400);
    }
  });

  it('/movements: missing token → 401', async () => {
    const res = await request(ctx.app).get('/api/movements');
    expect(res.status).toBe(401);
  });
});

describe('GET /movements/export', () => {
  let keySeq = 0;
  /** The ledger forbids UPDATE, so backdated rows are inserted with an explicit created_at. */
  const insertAt = (
    created_at: string,
    o: { type?: 'IN' | 'OUT' | 'ADJUST'; quantity?: number; reason?: string } = {},
  ) => {
    ctx.db
      .prepare(
        `INSERT INTO stock_movements
           (product_id, type, quantity_change, quantity_after, reason, idempotency_key, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(pid, o.type ?? 'IN', o.quantity ?? 1, 10, o.reason ?? null, `seed-${++keySeq}`, staffId, created_at);
  };
  const exportCsv = (query = '', auth: string | null = staff) => {
    const req = request(ctx.app).get(`/api/movements/export${query}`);
    if (auth) req.set('Authorization', auth);
    return req;
  };
  const lines = (text: string) => text.trimEnd().split('\n');
  const reasons = (text: string) => lines(text).slice(1).map((l) => l.split(',')[5]);

  it('200 → exact CSV headers, header row, and newest first', async () => {
    await move({ type: 'IN', quantity: 1, reason: 'first' }, 'e1');
    await move({ type: 'IN', quantity: 2, reason: 'second' }, 'e2');
    const res = await exportCsv();
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="movements.csv"');
    expect(lines(res.text)[0]).toBe('id,product_id,type,quantity_change,quantity_after,reason,created_by,created_at');
    expect(reasons(res.text)).toEqual(['second', 'first']);
  });

  it('type filter returns only matching rows', async () => {
    await move({ type: 'IN', quantity: 1 }, 'f1');
    await move({ type: 'OUT', quantity: 1 }, 'f2');
    const res = await exportCsv('?type=OUT');
    expect(res.status).toBe(200);
    expect(lines(res.text)).toHaveLength(2);
    expect(lines(res.text)[1]).toContain(',OUT,');
  });

  it('from and to filter by date, and to includes the whole day', async () => {
    insertAt('2026-03-09 23:59:59', { reason: 'before' });
    insertAt('2026-03-10 00:00:00', { reason: 'start' });
    insertAt('2026-03-10 23:30:00', { reason: 'late' });
    insertAt('2026-03-11 00:00:00', { reason: 'after' });

    expect(reasons((await exportCsv('?from=2026-03-10&to=2026-03-10')).text)).toEqual(['late', 'start']);
    expect(reasons((await exportCsv('?from=2026-03-11')).text)).toEqual(['after']);
    expect(reasons((await exportCsv('?to=2026-03-09')).text)).toEqual(['before']);
  });

  it('malformed date, unknown type, or from > to → 400 VALIDATION', async () => {
    for (const q of ['from=today', 'to=2026-02-31', 'type=XYZ', 'from=2026-12-01&to=2026-01-01']) {
      const res = await exportCsv(`?${q}`);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'VALIDATION' });
    }
  });

  it('missing token → 401', async () => {
    const res = await exportCsv('', null);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'UNAUTHORIZED' });
  });

  it('role below Staff → 403', async () => {
    const viewer = `Bearer ${jwt.sign({ role: 'viewer' }, process.env.JWT_SECRET!, { subject: String(staffId), expiresIn: '1h' })}`;
    const res = await exportCsv('', viewer);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'FORBIDDEN' });
  });

  it('reason with commas, quotes and newlines is quoted and escaped', async () => {
    await move({ type: 'IN', quantity: 1, reason: 'a, "b"\nc' }, 'q1');
    const res = await exportCsv();
    expect(res.text).toContain(`,"a, ""b""\nc",${staffId},`);
  });

  it('reason starting with each prefix character is neutralized', async () => {
    const prefixes = ['=', '+', '-', '@', '\t', '\r'];
    for (const c of prefixes) insertAt('2026-03-10 10:00:00', { reason: `${c}x` });
    const res = await exportCsv();
    for (const c of prefixes) expect(res.text).toContain(`'${c}x`);
  });

  it('negative quantity_change is not prefixed', async () => {
    await move({ type: 'ADJUST', quantity: -2, reason: 'count' }, 'n1', admin);
    const res = await exportCsv();
    expect(res.text).toContain(`,ADJUST,-2,3,count,${adminId},`);
    expect(res.text).not.toContain("'-2");
  });
});
