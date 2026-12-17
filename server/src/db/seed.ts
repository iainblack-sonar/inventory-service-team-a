import { openDb, applySchema, migrateCategoriesNocase } from './connection';
import { seedDemo } from './seedData';

const db = openDb();
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'users'").get()) applySchema(db);
migrateCategoriesNocase(db);
seedDemo(db);
console.log('Seed complete: admin@demo.com and staff@demo.com');
