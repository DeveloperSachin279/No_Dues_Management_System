/**
 * Security Telemetry & Bot/Scanner Guard (Memory-Bounded).
 *
 * Implements:
 * - Item 7: Track/throttle abusive requests and Slowloris-companion telemetry
 * - Item 9: Block common automated scanner/bot probes (.env, .git, wp-login, phpMyAdmin)
 * - Item 10: Track live HTTP traffic & security metrics (401/403/429/bot blocks) for HOD
 */

export interface SecurityEvent {
  ts: string;
  kind: 'BOT_PROBE' | 'IP_TEMP_BAN' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'RATE_LIMITED' | 'SERVER_ERROR';
  ip: string;
  method: string;
  path: string;
  status: number;
}

const MAX_RECENT_EVENTS = 30;
const MAX_SCANNER_IPS = 1000;
const SCANNER_WINDOW_MS = 10 * 60_000;
const SCANNER_BAN_THRESHOLD = 4;
const SCANNER_BAN_MS = 15 * 60_000;

const SCANNER_PATH_RE =
  /(^|\/)(\.env(\..*)?|\.git(\/|$)|\.htaccess|\.htpasswd|wp-login\.php|wp-admin|wp-content|xmlrpc\.php|phpmyadmin|adminer|actuator(\/|$)|cgi-bin(\/|$)|shell\.php|config\.php)|(\.(php|asp|aspx|jsp|cgi|bak|sql|old))$/i;

const SQLI_URL_RE =
  /(\bunion\s+(all\s+)?select\b|\binformation_schema\b|\bpg_sleep\s*\(|\bsleep\s*\(|\bbenchmark\s*\(|\bwaitfor\s+delay\b|;\s*(drop|delete|truncate|alter|insert|update)\s+|'\s*(or|and)\s+['"]?\d+['"]?\s*=\s*['"]?\d+|\/\*[\s\S]*\*\/|<\s*script\b|javascript\s*:)/i;

const metrics = {
  startedAt: new Date().toISOString(),
  totalRequests: 0,
  status2xx3xx: 0,
  status401: 0,
  status403: 0,
  status429: 0,
  status5xx: 0,
  botProbesBlocked: 0,
  invalidMethodOrUrlBlocked: 0,
};

const recentEvents: SecurityEvent[] = [];
const scannerTracker = new Map<string, { count: number; firstAt: number; bannedUntil: number }>();

const pruneTimer = setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of scannerTracker.entries()) {
    if (rec.bannedUntil <= now && now - rec.firstAt > SCANNER_WINDOW_MS) {
      scannerTracker.delete(ip);
    }
  }
}, 5 * 60_000);
pruneTimer.unref();

function pushEvent(evt: SecurityEvent): void {
  recentEvents.unshift(evt);
  if (recentEvents.length > MAX_RECENT_EVENTS) {
    recentEvents.length = MAX_RECENT_EVENTS;
  }
}

export function normalizeClientIp(ip: string | undefined): string {
  const raw = String(ip || 'unknown').replace(/^::ffff:/, '').trim();
  return raw || 'unknown';
}

export function isScannerProbePath(rawPath: string): boolean {
  return SCANNER_PATH_RE.test(rawPath);
}

export function hasSuspiciousUrlPayload(rawUrl: string): boolean {
  let decoded = rawUrl;
  try {
    decoded = decodeURIComponent(rawUrl);
  } catch {
    // keep rawUrl if malformed percent-encoding
  }
  return SQLI_URL_RE.test(rawUrl) || SQLI_URL_RE.test(decoded);
}

export function isBannedScannerIp(ip: string): boolean {
  const rec = scannerTracker.get(ip);
  if (!rec) return false;
  if (rec.bannedUntil > Date.now()) return true;
  if (Date.now() - rec.firstAt > SCANNER_WINDOW_MS) scannerTracker.delete(ip);
  return false;
}

export function recordBotProbe(ip: string, method: string, path: string): boolean {
  metrics.botProbesBlocked += 1;
  const now = Date.now();
  const prev = scannerTracker.get(ip);
  let bannedNow = false;

  if (!prev || now - prev.firstAt > SCANNER_WINDOW_MS) {
    if (!prev && scannerTracker.size >= MAX_SCANNER_IPS) {
      const oldest = scannerTracker.keys().next().value;
      if (oldest !== undefined) scannerTracker.delete(oldest);
    }
    scannerTracker.set(ip, { count: 1, firstAt: now, bannedUntil: 0 });
  } else {
    prev.count += 1;
    if (prev.count >= SCANNER_BAN_THRESHOLD && prev.bannedUntil <= now) {
      prev.bannedUntil = now + SCANNER_BAN_MS;
      bannedNow = true;
    }
  }

  pushEvent({
    ts: new Date().toISOString(),
    kind: bannedNow ? 'IP_TEMP_BAN' : 'BOT_PROBE',
    ip,
    method,
    path: path.slice(0, 120),
    status: bannedNow ? 403 : 404,
  });

  return bannedNow;
}

export function recordInvalidRequestBlocked(): void {
  metrics.invalidMethodOrUrlBlocked += 1;
}

export function recordSecurityResponse(status: number, ip: string, method: string, path: string): void {
  metrics.totalRequests += 1;
  if (status < 400) {
    metrics.status2xx3xx += 1;
    return;
  }
  if (status === 401) {
    metrics.status401 += 1;
    pushEvent({ ts: new Date().toISOString(), kind: 'UNAUTHORIZED', ip, method, path: path.slice(0, 120), status });
  } else if (status === 403) {
    metrics.status403 += 1;
    pushEvent({ ts: new Date().toISOString(), kind: 'FORBIDDEN', ip, method, path: path.slice(0, 120), status });
  } else if (status === 429) {
    metrics.status429 += 1;
    pushEvent({ ts: new Date().toISOString(), kind: 'RATE_LIMITED', ip, method, path: path.slice(0, 120), status });
  } else if (status >= 500) {
    metrics.status5xx += 1;
    pushEvent({ ts: new Date().toISOString(), kind: 'SERVER_ERROR', ip, method, path: path.slice(0, 120), status });
  }
}

export function getSecurityMetricsSnapshot() {
  const now = Date.now();
  let activeScannerBans = 0;
  for (const rec of scannerTracker.values()) {
    if (rec.bannedUntil > now) activeScannerBans += 1;
  }
  return {
    started_at: metrics.startedAt,
    total_requests: metrics.totalRequests,
    status_2xx_3xx: metrics.status2xx3xx,
    status_401: metrics.status401,
    status_403: metrics.status403,
    status_429: metrics.status429,
    status_5xx: metrics.status5xx,
    bot_probes_blocked: metrics.botProbesBlocked,
    invalid_requests_blocked: metrics.invalidMethodOrUrlBlocked,
    active_scanner_bans: activeScannerBans,
    recent_events: [...recentEvents],
  };
}

