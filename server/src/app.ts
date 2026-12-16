import express from 'express';
import type Database from 'better-sqlite3';
import { authRouter } from './modules/auth/auth.routes';
import { usersRouter } from './modules/users/users.routes';
import { categoriesRouter } from './modules/categories/categories.routes';
import { errorHandler } from './middleware/errors';
import { movementsRouter } from './modules/movements/movements.routes';
import { productsRouter } from './modules/products/products.routes';
import { dashboardRouter } from './modules/dashboard/dashboard.routes';
import cors from 'cors';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Accept a database externally so tests can use SQLite :memory:. Do not call listen here. */
export function createApp(db: Database.Database, opts: { staticDir?: string } = {}) {
  const app = express();
  app.locals.db = db; // requireAuth reads the user status from here on every request.
  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

  app.use(helmet());

  // CORS_ORIGIN: comma-separated list of allowed frontend domains. Leave empty to disable CORS.
  const origins = (process.env.CORS_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (origins.length) app.use(cors({ origin: origins }));
  app.use(express.json());

  app.get('/health', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true });

  });

  app.use('/api/auth', authRouter(db));
  app.use('/api/users', usersRouter(db));
  app.use('/api/categories', categoriesRouter(db));
  app.use('/api/products', productsRouter(db));
  app.use('/api/dashboard', dashboardRouter(db));
  app.use('/api', movementsRouter(db)); // This router contains multiple paths, so mount it at /api itself.

  // Unknown API routes return JSON, never the SPA shell.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' });
  });

  // Serve the built client and fall back to index.html for client-side routes.
  const { staticDir } = opts;
  if (staticDir && existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get(/^(?!\/api|\/health).*/, (_req, res) => {
      res.sendFile(join(staticDir, 'index.html'));
    });
  }

  app.use(errorHandler); // Must be registered last.
  return app;
}
