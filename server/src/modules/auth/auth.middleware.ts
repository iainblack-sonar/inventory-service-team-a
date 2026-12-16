import type { RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import { AppError } from '../../middleware/errors';
import { jwtSecret } from '../../config';
import type { Role } from '../users/users.repo';

/**
 * Verify the JWT and attach req.user. Invalid, missing, or expired tokens return 401.
 * After verification, the user is read from the database on every request (no caching), so a
 * missing or disabled user gets 401 immediately, even while the token is still unexpired.
 */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw new AppError('UNAUTHORIZED');
  let p: jwt.JwtPayload;
  try {
    p = jwt.verify(header.slice(7), jwtSecret(), { algorithms: ['HS256'] }) as jwt.JwtPayload;
  } catch {
    throw new AppError('UNAUTHORIZED');
  }
  const id = Number(p.sub);
  const db = req.app.locals.db as Database.Database;
  const user = db.prepare('SELECT is_active FROM users WHERE id = ?').get(id) as
    | { is_active: number }
    | undefined;
  if (!user || user.is_active !== 1) throw new AppError('UNAUTHORIZED');
  req.user = { id, role: p.role as Role };
  next();
};

/** Use after requireAuth. Insufficient permissions return 403. */
export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) throw new AppError('FORBIDDEN');
    next();
  };
