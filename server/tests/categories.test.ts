import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { makeApp, authHeader } from './helpers';
import { openDb, applySchema, migrateCategoriesNocase } from '../src/db/connection';
import { createApp } from '../src/app';
import type Database from 'better-sqlite3';

let app: ReturnType<typeof makeApp>['app'];
const admin = authHeader('admin');

beforeEach(() => {
  app = makeApp().app;
});

describe('categories', () => {
  it('POST creates a category → 201 and trims whitespace', async () => {
    const res = await request(app).post('/api/categories').set('Authorization', admin).send({ name: '  Laptop  ' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: 1, name: 'Laptop' });
  });

  it('GET returns the created list', async () => {
    await request(app).post('/api/categories').set('Authorization', admin).send({ name: 'Laptop' });
    const res = await request(app).get('/api/categories').set('Authorization', admin);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: 1, name: 'Laptop' }]);
  });

  it('duplicate name → 409 CONFLICT', async () => {
    await request(app).post('/api/categories').set('Authorization', admin).send({ name: 'Laptop' });
    const res = await request(app).post('/api/categories').set('Authorization', admin).send({ name: 'Laptop' });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'CONFLICT' });
  });

  it('case-variant names → 409 CONFLICT', async () => {
    await request(app).post('/api/categories').set('Authorization', admin).send({ name: 'Phones' });
    for (const name of ['phones', 'PHONES']) {
      const res = await request(app).post('/api/categories').set('Authorization', admin).send({ name });
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: 'CONFLICT' });
    }
  });

  it('" Phones " is stored as Phones, and phones → 409 CONFLICT', async () => {
    const created = await request(app).post('/api/categories').set('Authorization', admin).send({ name: ' Phones ' });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ id: 1, name: 'Phones' });
    const dup = await request(app).post('/api/categories').set('Authorization', admin).send({ name: 'phones' });
    expect(dup.status).toBe(409);
    expect(dup.body).toEqual({ error: 'CONFLICT' });
  });

  it('empty name → 400 VALIDATION', async () => {
    const res = await request(app).post('/api/categories').set('Authorization', admin).send({ name: '   ' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'VALIDATION' });
  });

  it('empty name after trimming → 400 VALIDATION and no row is created', async () => {
    const res = await request(app).post('/api/categories').set('Authorization', admin).send({ name: '   ' });
    expect(res.status).toBe(400);
    const list = await request(app).get('/api/categories').set('Authorization', admin);
    expect(list.body).toEqual([]);
  });

  it('missing body → 400 VALIDATION', async () => {
    const res = await request(app).post('/api/categories').set('Authorization', admin);
    expect(res.status).toBe(400);
  });
});

/** A database shaped like the old schema: categories.name is case-sensitive. */
function legacyDb(): Database.Database {
  const db = openDb(':memory:');
  applySchema(db);
  db.exec('DROP TABLE categories; CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);');
  return db;
}

function categoriesSql(db: Database.Database): string {
  return (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'categories'").get() as { sql: string }).sql;
}

describe('categories migration to NOCASE', () => {
  it('fails with both colliding names and leaves the schema unchanged', () => {
    const db = legacyDb();
    db.exec("INSERT INTO categories (id, name) VALUES (1, 'Phones'), (2, 'phones'), (3, 'Laptop')");
    const before = categoriesSql(db);

    expect(() => migrateCategoriesNocase(db)).toThrow(/"Phones"[\s\S]*"phones"/);
    expect(categoriesSql(db)).toBe(before);
    expect(categoriesSql(db)).not.toMatch(/COLLATE\s+NOCASE/i);
    expect(db.prepare('SELECT id, name FROM categories ORDER BY id').all()).toEqual([
      { id: 1, name: 'Phones' },
      { id: 2, name: 'phones' },
      { id: 3, name: 'Laptop' },
    ]);
  });

  it('on a clean database, preserves rows and ids and then rejects case-variant inserts with 409', async () => {
    const db = legacyDb();
    db.exec("INSERT INTO categories (id, name) VALUES (3, 'Laptop'), (7, 'Phones')");
    db.prepare("INSERT INTO products (sku, name, category_id) VALUES ('A1', 'Phone X', 7)").run();

    migrateCategoriesNocase(db);

    expect(db.prepare('SELECT id, name FROM categories ORDER BY id').all()).toEqual([
      { id: 3, name: 'Laptop' },
      { id: 7, name: 'Phones' },
    ]);
    expect(db.prepare("SELECT category_id FROM products WHERE sku = 'A1'").get()).toEqual({ category_id: 7 });

    const res = await request(createApp(db))
      .post('/api/categories')
      .set('Authorization', admin)
      .send({ name: 'PHONES' });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'CONFLICT' });
  });

  it('is a no-op on a database that already uses NOCASE', () => {
    const db = openDb(':memory:');
    applySchema(db);
    db.exec("INSERT INTO categories (id, name) VALUES (1, 'Phones')");
    const before = categoriesSql(db);

    migrateCategoriesNocase(db);

    expect(categoriesSql(db)).toBe(before);
    expect(db.prepare('SELECT id, name FROM categories').all()).toEqual([{ id: 1, name: 'Phones' }]);
  });
});
