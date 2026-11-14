/**
 * Server entry — No Dues & Academic Clearance Management System (Phase 2+).
 * Production DB: Supabase PostgreSQL. Legacy SQLite app preserved at
 * server/index.legacy.ts (unmounted; kept as operational rollback reference).
 */
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import db, { initDb } from './db/db.js';
import { assertProductionEnv, staticServingEnabled, validateProductionEnv } from './config/validateEnv.js';
import authRoutes from './routes/auth.routes.js';
import facultyRoutes from './routes/faculty.routes.js';
import tgRoutes from './routes/tg.routes.js';
import hodRoutes from './routes/hod.routes.js';
import studentRoutes from './routes/student.routes.js';
import clearanceRoutes from './routes/clearance.routes.js';
import reportsRoutes from './routes/reports.routes.js';
import auditRoutes from './routes/audit.routes.js';
import notificationsRoutes from './routes/notifications.routes.js';
import adminRoutes from './routes/admin.routes.js';
import excelRoutes from './routes/excel.routes.js';
import { log } from './services/log.js';

const app = express();
app.disable('x-powered-by');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Same-origin single-service deployments do not need CORS; enable it only when
// an explicit origin list is supplied (split frontend/API deployment). A stray
// localhost default in production would otherwise allow local cross-origin apps.
const DEFAULT_ORIGIN = IS_PRODUCTION ? '' : 'http://localhost:5173';
const CLIENT_ORIGINS = (process.env.CLIENT_ORIGIN ?? DEFAULT_ORIGIN)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const trustProxy = Number(process.env.TRUST_PROXY ?? 1);
app.set('trust proxy', Number.isFinite(trustProxy) ? trustProxy : 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
if (CLIENT_ORIGINS.length > 0) {
  app.use(cors({ origin: CLIENT_ORIGINS, credentials: false, maxAge: 600 }));
}

// Production single-service mode: Express serves the Vite build. Hashed assets
// are immutable; index.html and SPA fallbacks are never cached so a deploy is
// picked up immediately.
const SERVE_STATIC = staticServingEnabled();
const STATIC_DIR = path.resolve(process.cwd(), 'dist');
const STATIC_INDEX = path.join(STATIC_DIR, 'index.html');

// Request correlation for production logs; also returned to the caller.
app.use((req: Request, res: Response, next: NextFunction) => {
  const requestId = String(req.headers['x-request-id'] || crypto.randomUUID());
  res.setHeader('X-Request-Id', requestId);
  (req as any).requestId = requestId;
  next();
});

// API responses may contain role-scoped data and must never be cached by a
// shared proxy or the browser back/forward cache.
app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Rate protection: global ceiling + tight limits on credential endpoints.
const globalLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please retry shortly.' },
});
const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  // Only failed attempts count toward the brute-force ceiling. Successful
  // logins are not attacks, and a whole campus can legitimately share one
  // NAT/public IP — counting successes there would lock out real users.
  skipSuccessfulRequests: true,
  message: { error: 'Too many authentication attempts. Try again later.' },
});
app.use('/api', globalLimiter);

// ---------------------------------------------------------------- health ---
// Readiness probe: 503 when the database is unreachable so load balancers stop
// routing to a broken instance. `/api/health` remains public by design.
app.get('/api/health', async (_req: Request, res: Response) => {
  const started = Date.now();
  let dbOk = false;
  try {
    await db.query('SELECT 1');
    dbOk = true;
  } catch { dbOk = false; }
  res.status(dbOk ? 200 : 503).json({
    status: dbOk ? 'ok' : 'degraded',
    service: 'No Dues & Academic Clearance API',
    db: dbOk,
    latencyMs: Date.now() - started,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// ---------------------------------------------------------------- routes ---
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/faculty', facultyRoutes);
app.use('/api/tg', tgRoutes);
app.use('/api/hod', hodRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/clearance', clearanceRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/excel', excelRoutes);

// Unknown API paths return JSON, never an HTML error page.
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
});

// ---------------------------------------------------- static SPA (prod) ------
if (SERVE_STATIC) {
  app.use('/assets', express.static(path.join(STATIC_DIR, 'assets'), {
    index: false,
    immutable: true,
    maxAge: '1y',
  }));
  app.use(express.static(STATIC_DIR, {
    index: false,
    maxAge: '1h',
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-store');
    },
  }));
  app.get('*', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(STATIC_INDEX, (err) => {
      if (err) next(err);
    });
  });
}

// ------------------------------------------------------- error handling ---
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  const status = err.status || err.statusCode || (err.name === 'SyntaxError' ? 400 : 500);
  const requestId = (req as any).requestId;
  if (status >= 500) {
    log.error('api', 'unhandled_error', {
      requestId, path: req.originalUrl, method: req.method, message: err.message, stack: err.stack?.split('\n').slice(0, 4),
    });
  } else {
    log.warn('api', 'request_rejected', { requestId, path: req.originalUrl, status, message: err.message });
  }
  // Never leak internals at 5xx in production.
  const message = status >= 500 && IS_PRODUCTION
    ? 'An unexpected server error occurred.'
    : err.message || 'An unexpected server error occurred.';
  res.status(status).json({ error: message });
});

// ------------------------------------------------------------- lifecycle ---
export async function createServer(): Promise<typeof app> {
  // Fail fast on unsafe production configuration before opening the DB pool.
  if (IS_PRODUCTION) {
    for (const issue of validateProductionEnv().filter((item) => item.severity === 'warning')) {
      log.warn('server', 'config_warning', { variable: issue.variable, message: issue.message });
    }
    assertProductionEnv();
  }
  if (SERVE_STATIC && !fs.existsSync(STATIC_INDEX)) {
    throw new Error(`SERVE_STATIC is enabled but ${STATIC_INDEX} is missing. Run "npm run build".`);
  }
  await initDb();
  return app;
}

const isEntry = process.env.RUN_AS_SERVER !== '0';
if (isEntry) {
  const PORT = Number(process.env.PORT || 5000);
  let httpServer: import('http').Server;

  createServer()
    .then(() => {
      httpServer = app.listen(PORT, () => {
        log.info('server', 'listening', { port: PORT, db: 'supabase-postgres' });
      });

      const shutdown = async (signal: string) => {
        log.info('server', 'shutting_down', { signal });
        httpServer.close(async () => {
          try { await db.close(); } catch { /* pool may already be closed */ }
          log.info('server', 'shutdown_complete', {});
          process.exit(0);
        });
        setTimeout(() => process.exit(1), 10_000).unref();
      };
      process.on('SIGINT', () => void shutdown('SIGINT'));
      process.on('SIGTERM', () => void shutdown('SIGTERM'));
    })
    .catch((err) => {
      log.error('server', 'startup_failed', { err: String(err) });
      process.exit(1);
    });
}

export default app;
