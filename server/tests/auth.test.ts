import request from 'supertest';
import jwt from 'jsonwebtoken';
import { describe, it, expect, beforeEach } from 'vitest';
import { makeApp, addUser, addProduct, authHeader } from './helpers';

let ctx: ReturnType<typeof makeApp>;

beforeEach(() => {
  ctx = makeApp();
  addUser(ctx.db, { email: 'admin@demo.com', role: 'admin' });
  addUser(ctx.db, { email: 'staff@demo.com', role: 'staff' });
  addUser(ctx.db, { email: 'off@demo.com', isActive: 0 });
});

const login = (email: string, password = 'Demo@12345') =>
  request(ctx.app).post('/api/auth/login').send({ email, password });

const idOf = (email: string) =>
  (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number }).id;

/** Every protected route mounted under /api. */
const protectedRoutes: Array<['get' | 'post', string]> = [
  ['get', '/api/categories'],
  ['post', '/api/categories'],
  ['get', '/api/products'],
  ['get', '/api/products/low-stock'],
  ['post', '/api/products'],
  ['get', '/api/dashboard/summary'],
  ['get', '/api/movements'],
  ['get', '/api/products/1/movements'],
  ['post', '/api/products/1/movements'],
  ['post', '/api/users'],
];

describe('login', () => {
  it('valid credentials → 200 with token and role', async () => {
    const res = await login('admin@demo.com');
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.role).toBe('admin');
  });

  it('incorrect password → 401 INVALID_CREDENTIALS', async () => {
    const res = await login('admin@demo.com', 'incorrect-password');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'INVALID_CREDENTIALS' });
  });

  it('unknown email → 401 (same error as an incorrect password)', async () => {
    const res = await login('missing@demo.com');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'INVALID_CREDENTIALS' });
  });

  it('disabled account → 401', async () => {
    expect((await login('off@demo.com')).status).toBe(401);
  });

  it('missing password → 400 VALIDATION', async () => {
    const res = await request(ctx.app).post('/api/auth/login').send({ email: 'admin@demo.com' });
    expect(res.status).toBe(400);
  });
});

describe('requireAuth / requireRole', () => {
  it('missing token → 401 UNAUTHORIZED', async () => {
    const res = await request(ctx.app).get('/api/categories');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'UNAUTHORIZED' });
  });

  it('invalid token signature → 401', async () => {
    const bad = jwt.sign({ role: 'admin' }, 'secret-khac-secret-khac-secret-khac-12', { subject: '1' });
    const res = await request(ctx.app).get('/api/categories').set('Authorization', `Bearer ${bad}`);
    expect(res.status).toBe(401);
  });

  it('expired token → 401', async () => {
    const old = jwt.sign({ role: 'admin' }, process.env.JWT_SECRET!, { subject: '1', expiresIn: -10 });
    const res = await request(ctx.app).get('/api/categories').set('Authorization', `Bearer ${old}`);
    expect(res.status).toBe(401);
  });

  it('staff can read categories → 200', async () => {
    const res = await request(ctx.app).get('/api/categories').set('Authorization', authHeader('staff'));
    expect(res.status).toBe(200);
  });

  it('staff cannot create a category → 403 FORBIDDEN', async () => {
    const res = await request(ctx.app)
      .post('/api/categories')
      .set('Authorization', authHeader('staff'))
      .send({ name: 'Laptop' });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'FORBIDDEN' });
  });
});

describe('disabled or deleted users', () => {
  it.each(protectedRoutes)('%s %s with a valid token of a disabled user → 401 UNAUTHORIZED', async (method, path) => {
    const id = addUser(ctx.db, { email: 'disabled-admin@demo.com', role: 'admin', isActive: 0 });
    const res = await request(ctx.app)[method](path).set('Authorization', authHeader('admin', id));
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'UNAUTHORIZED' });
  });

  it('active user gets a normal response on each GET route', async () => {
    const productId = addProduct(ctx.db);
    const header = authHeader('staff', idOf('staff@demo.com'));
    const getRoutes = protectedRoutes.filter(([m]) => m === 'get').map(([, p]) => p.replace('/1/', `/${productId}/`));
    for (const path of getRoutes) {
      const res = await request(ctx.app).get(path).set('Authorization', header);
      expect(res.status, path).toBe(200);
    }
  });

  it('active user gets a normal response on each POST route', async () => {
    const productId = addProduct(ctx.db);
    const admin = authHeader('admin', idOf('admin@demo.com'));
    const staff = authHeader('staff', idOf('staff@demo.com'));
    const cases: Array<{ path: string; header: string; body: object; status: number; idempotencyKey?: string }> = [
      { path: '/api/categories', header: admin, body: { name: 'Laptop' }, status: 201 },
      {
        path: '/api/products',
        header: admin,
        body: { sku: 'NEW-1', name: 'New product', min_quantity: 0 },
        status: 201,
      },
      {
        path: `/api/products/${productId}/movements`,
        header: staff,
        body: { type: 'IN', quantity: 5 },
        status: 201,
        idempotencyKey: 'active-user-post-1',
      },
      {
        path: '/api/users',
        header: admin,
        body: { email: 'post-new@demo.com', name: 'Post New', password: 'Demo@12345', role: 'staff' },
        status: 201,
      },
    ];
    for (const c of cases) {
      let req = request(ctx.app).post(c.path).set('Authorization', c.header);
      if (c.idempotencyKey) req = req.set('Idempotency-Key', c.idempotencyKey);
      const res = await req.send(c.body);
      expect(res.status, c.path).toBe(c.status);
    }
  });

  it('token issued, then user disabled → 401 on the next request', async () => {
    const id = addUser(ctx.db, { email: 'later-off@demo.com', role: 'staff' });
    const header = authHeader('staff', id);
    expect((await request(ctx.app).get('/api/categories').set('Authorization', header)).status).toBe(200);

    ctx.db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(id);

    const res = await request(ctx.app).get('/api/categories').set('Authorization', header);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'UNAUTHORIZED' });
  });

  it('token for a user deleted after issuance → 401', async () => {
    const id = addUser(ctx.db, { email: 'deleted@demo.com', role: 'staff' });
    const header = authHeader('staff', id);
    ctx.db.prepare('DELETE FROM users WHERE id = ?').run(id);

    const res = await request(ctx.app).get('/api/products').set('Authorization', header);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'UNAUTHORIZED' });
  });
});

describe('POST /users', () => {
  const body = { email: 'new@demo.com', name: 'New Staff Member', password: 'Demo@12345', role: 'staff' };

  it('admin creates a user → 201 and password_hash is omitted', async () => {
    const res = await request(ctx.app).post('/api/users').set('Authorization', authHeader('admin')).send(body);
    expect(res.status).toBe(201);
    expect(res.body.email).toBe('new@demo.com');
    expect(res.body).not.toHaveProperty('password_hash');
  });

  it('staff cannot create a user → 403', async () => {
    const res = await request(ctx.app).post('/api/users').set('Authorization', authHeader('staff')).send(body);
    expect(res.status).toBe(403);
  });

  it('duplicate email → 409 CONFLICT', async () => {
    const res = await request(ctx.app)
      .post('/api/users')
      .set('Authorization', authHeader('admin'))
      .send({ ...body, email: 'staff@demo.com' });
    expect(res.status).toBe(409);
  });

  it('password shorter than 8 characters → 400', async () => {
    const res = await request(ctx.app)
      .post('/api/users')
      .set('Authorization', authHeader('admin'))
      .send({ ...body, password: '123' });
    expect(res.status).toBe(400);
  });

  it('newly created account can sign in', async () => {
    await request(ctx.app).post('/api/users').set('Authorization', authHeader('admin')).send(body);
    expect((await login('new@demo.com')).status).toBe(200);
  });
});
