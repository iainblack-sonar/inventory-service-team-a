import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, applySchema, migrateCategoriesNocase } from './db/connection';
import { seedDemo } from './db/seedData';
import { createApp } from './app';
import { jwtSecret } from './config';

jwtSecret(); // Fail immediately at startup if JWT_SECRET is missing.

const db = openDb();
const hasTables = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'users'").get();
if (!hasTables) applySchema(db);
migrateCategoriesNocase(db); // Upgrades databases created before category names became case-insensitive.

// Demo: free-host disks are cleared on restart, so create sample data when the database is empty.
if (process.env.AUTO_SEED === '1') {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (n === 0) {
    seedDemo(db);
    console.log('Demo data created (AUTO_SEED=1)');
  }
}

const staticDir = process.env.STATIC_DIR ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../client/dist');
const port = Number(process.env.PORT ?? 3000);
createApp(db, { staticDir }).listen(port, () => console.log(`Server ready on http://localhost:${port}`));
