import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

/** Open a SQLite connection with the required PRAGMAs. Use ':memory:' for tests. */
export function openDb(file: string = process.env.DB_PATH ?? 'data/inventory.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');   // Improves concurrent reads and writes.
  db.pragma('busy_timeout = 5000');  // Wait up to 5 seconds instead of failing with SQLITE_BUSY.
  db.pragma('foreign_keys = ON');    // SQLite disables this by default; enable it for every connection.
  return db;
}

/** Run schema.sql to create the tables. */
export function applySchema(db: Database.Database) {
  db.exec(fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
}

/**
 * Upgrade an existing database so categories.name is case-insensitive (UNIQUE COLLATE NOCASE).
 * Does nothing if the table already has the new collation. If case-variant duplicates exist,
 * throws and changes nothing. Otherwise rebuilds the table in one transaction, keeping all ids.
 */
export function migrateCategoriesNocase(db: Database.Database) {
  const table = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'categories'")
    .get() as { sql: string } | undefined;
  if (!table || /COLLATE\s+NOCASE/i.test(table.sql)) return;

  const colliding = db
    .prepare(
      `SELECT c.name FROM categories c
       WHERE (SELECT COUNT(*) FROM categories d WHERE d.name COLLATE NOCASE = c.name COLLATE NOCASE) > 1
       ORDER BY c.name`,
    )
    .all() as { name: string }[];
  if (colliding.length > 0) {
    throw new Error(
      `Cannot make category names case-insensitive; colliding names: ${colliding
        .map((r) => JSON.stringify(r.name))
        .join(', ')}. Rename or merge them, then restart.`,
    );
  }

  // Table rebuild: foreign keys must be off during DROP TABLE, and the pragma cannot change inside a transaction.
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE categories_new (
          id   INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE
        );
        INSERT INTO categories_new (id, name) SELECT id, name FROM categories;
        DROP TABLE categories;
        ALTER TABLE categories_new RENAME TO categories;
      `);
      if ((db.pragma('foreign_key_check') as unknown[]).length > 0) {
        throw new Error('Category migration would break product foreign keys; changes rolled back.');
      }
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}
