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
import noticesRoutes from './routes/notices.routes.js';
import supportRoutes from './routes/support.routes.js';
import { log } from './services/log.js';
import { initCronJobs, stopCronJobs } from './services/cronService.js';
import {
  hasSuspiciousUrlPayload,
  isBannedScannerIp,
  isScannerProbePath,
  normalizeClientIp,
  recordBotProbe,
  recordInvalidRequestBlocked,
  recordSecurityResponse,
} from './services/securityMonitor.js';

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
const SERVE_STATIC = staticServingEnabled();
const STATIC_DIR = path.resolve(process.cwd(), 'dist');
const STATIC_INDEX = path.join(STATIC_DIR, 'index.html');
const HARDENED_MODE = IS_PRODUCTION || SERVE_STATIC;

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  frameguard: { action: 'deny' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  contentSecurityPolicy: HARDENED_MODE
    ? {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      }
    : false,
}));
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
if (!IS_PRODUCTION && !SERVE_STATIC) {
  // In local split dev mode, allow Vite frontend on LAN/localhost
  app.use(cors({ origin: true, credentials: false, maxAge: 600 }));
} else if (CLIENT_ORIGINS.length > 0) {
  app.use(cors({ origin: CLIENT_ORIGINS, credentials: false, maxAge: 600 }));
}

// Request correlation, bot/scanner probe defense & traffic metrics telemetry.
app.use((req: Request, res: Response, next: NextFunction) => {
  const requestId = String(req.headers['x-request-id'] || crypto.randomUUID());
  res.setHeader('X-Request-Id', requestId);
  (req as any).requestId = requestId;

  const clientIp = normalizeClientIp(req.ip);
  const rawUrl = req.originalUrl || req.url || '';

  res.on('finish', () => {
    recordSecurityResponse(res.statusCode, clientIp, req.method, req.path || rawUrl);
  });

  if (req.method === 'TRACE' || req.method === 'TRACK') {
    recordInvalidRequestBlocked();
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  if (rawUrl.length > 2048 || rawUrl.includes('\0') || /%00/i.test(rawUrl) || hasSuspiciousUrlPayload(rawUrl)) {
    recordInvalidRequestBlocked();
    log.warn('security', 'suspicious_request_blocked', { requestId, ip: clientIp, method: req.method, path: req.path });
    res.status(400).json({ error: 'Invalid or unsafe request parameter.' });
    return;
  }

  if (isBannedScannerIp(clientIp)) {
    res.status(403).json({ error: 'Temporarily blocked due to repeated invalid probes.' });
    return;
  }

  if (isScannerProbePath(req.path)) {
    const bannedNow = recordBotProbe(clientIp, req.method, req.path);
    log.warn('security', bannedNow ? 'scanner_ip_banned' : 'bot_probe_blocked', {
      requestId, ip: clientIp, method: req.method, path: req.path,
    });
    res.status(bannedNow ? 403 : 404).json({ error: 'Not found.' });
    return;
  }

  next();
});

// API responses may contain role-scoped data and must never be cached by
// Cloudflare/shared proxies or browser back/forward caches.
app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Vary', 'Authorization');
  next();
});

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Tiered rate protection: global ceiling + strict auth / sync / write limits.
const globalLimiter = rateLimit({
  windowMs: 60_000,
  limit: HARDENED_MODE ? 350 : 1500,
  skip: (req) => req.path === '/health',
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please retry shortly.' },
});
const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many authentication attempts. Try again later.' },
});
const syncLimiter = rateLimit({
  windowMs: 5 * 60_000,
  limit: HARDENED_MODE ? 20 : 100,
  skip: (req) => req.method === 'GET',
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Sync rate limit exceeded. Wait a few minutes before retrying.' },
});
const writeLimiter = rateLimit({
  windowMs: 60_000,
  limit: HARDENED_MODE ? 120 : 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many workflow modifications. Slow down briefly.' },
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
app.use('/api/clearance', writeLimiter, clearanceRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/admin', writeLimiter, adminRoutes);
app.use('/api/excel', syncLimiter, excelRoutes);
app.use('/api/notices', writeLimiter, noticesRoutes);
app.use('/api/support', writeLimiter, supportRoutes);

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
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  // Handle invalid UUID/numeric SQL parameter syntax cleanly as 400 instead of 500
  const isInvalidSqlInput = err?.code === '22P02' || err?.code === '22003';
  const status = isInvalidSqlInput ? 400 : (err.status || err.statusCode || (err.name === 'SyntaxError' ? 400 : 500));
  const requestId = (req as any).requestId;
  if (status >= 500) {
    log.error('api', 'unhandled_error', {
      requestId, path: req.originalUrl, method: req.method, message: err.message, stack: err.stack?.split('\n').slice(0, 4),
    });
  } else {
    log.warn('api', 'request_rejected', { requestId, path: req.originalUrl, status, message: err.message });
  }
  // Never leak SQL internals, stack traces, or schema details in HTTP error bodies.
  const message = isInvalidSqlInput
    ? 'Invalid identifier or parameter format.'
    : status >= 500
      ? `An unexpected server error occurred. (ref: ${requestId})`
      : err.message || 'Invalid request.';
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
        // Start automated background schedulers (e.g. 5:00 PM IST Google Sheet sync)
        initCronJobs();
      });
      // Slowloris / slow-HTTP DDoS protection while allowing up to 60s for live Google Sheet syncs
      httpServer.headersTimeout = 15_000;
      httpServer.requestTimeout = 60_000;
      httpServer.keepAliveTimeout = 65_000;

      const shutdown = async (signal: string) => {
        log.info('server', 'shutting_down', { signal });
        stopCronJobs();
        httpServer.close(async () => {
          try { await db.close(); } catch { /* pool may already be closed */ }
          log.info('server', 'shutdown_complete', {});
          process.exit(0);
        });
        setTimeout(() => process.exit(1), 10_000).unref();
      };
      process.on('SIGINT', () => void shutdown('SIGINT'));
      process.on('SIGTERM', () => void shutdown('SIGTERM'));

      process.on('unhandledRejection', (reason: any) => {
        log.warn('server', 'unhandled_rejection_caught', {
          message: reason?.message || String(reason),
          code: reason?.code,
        });
      });

      process.on('uncaughtException', (err: any) => {
        log.warn('server', 'uncaught_exception_caught', {
          message: err?.message || String(err),
          code: err?.code,
        });
      });
    })
    .catch((err) => {
      log.error('server', 'startup_failed', { err: String(err) });
      process.exit(1);
    });
}

export default app;
