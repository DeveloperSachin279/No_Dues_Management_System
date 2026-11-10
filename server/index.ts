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
import db, { initDb } from './db/db.js';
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

const CLIENT_ORIGINS = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
app.set('trust proxy', Number(process.env.TRUST_PROXY || 1));
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: CLIENT_ORIGINS, credentials: false, maxAge: 600 }));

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
  skipSuccessfulRequests: false,
  message: { error: 'Too many authentication attempts. Try again later.' },
});
app.use('/api', globalLimiter);

// ---------------------------------------------------------------- health ---
app.get('/api/health', async (_req: Request, res: Response) => {
  const started = Date.now();
  let dbOk = false;
  try {
    await db.query('SELECT 1');
    dbOk = true;
  } catch { dbOk = false; }
  res.json({
    status: dbOk ? 'ok' : 'degraded',
    service: 'No Dues & Academic Clearance API',
    db: dbOk,
    latencyMs: Date.now() - started,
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
  const message = status >= 500 && process.env.NODE_ENV === 'production'
    ? 'An unexpected server error occurred.'
    : err.message || 'An unexpected server error occurred.';
  res.status(status).json({ error: message });
});

// ------------------------------------------------------------- lifecycle ---
export async function createServer(): Promise<typeof app> {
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
