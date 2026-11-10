/**
 * Phase 13 deployment smoke test — production build + single-service runtime.
 *
 * Proves the artifact that will actually be deployed:
 *   - production environment validation accepts the real config and rejects
 *     unsafe variants with actionable errors;
 *   - Express serves the built SPA (root + deep link) with no-store index and
 *     immutable hashed assets;
 *   - the API still owns /api: JSON health, JSON 404 and JSON 401;
 *   - helmet headers are applied and path traversal cannot read server/.env;
 *   - the compiled entrypoint `dist-server/index.js` boots, serves traffic and
 *     terminates when asked.
 *
 * Run: npm run test:deploy   (builds client + server first)
 */
import http from 'http';
import fs from 'fs';
import path from 'path';
import net from 'net';
import { spawn, ChildProcess } from 'child_process';
import { AddressInfo } from 'net';
import db from '../db/db.js';
import { validateProductionEnv } from '../config/validateEnv.js';
import { shouldExposeResetToken } from '../routes/auth.routes.js';

process.env.RUN_AS_SERVER = '0';
process.env.NODE_ENV = 'production';
process.env.SERVE_STATIC = '1';

if (!fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'))) {
  console.error('✗ dist/index.html is missing — run "npm run build" first.');
  process.exit(1);
}

// Imported after the environment is pinned: index.ts decides static serving at
// module load time.
const { createServer } = await import('../index.js');
const app = await createServer();
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const children = new Set<ChildProcess>();

interface Case { name: string; run: () => Promise<string | true>; }
const cases: Case[] = [];
const check = (name: string, run: Case['run']) => cases.push({ name, run });

interface HttpResult { status: number; body: any; text: string; headers: Headers }
async function get(endpoint: string, headers: Record<string, string> = {}): Promise<HttpResult> {
  const res = await fetch(`${baseUrl}${endpoint}`, { headers });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body, text, headers: res.headers };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = (probe.address() as AddressInfo).port;
      probe.close(() => resolve(port));
    });
  });
}

async function waitForHealth(url: string, timeoutMs = 20_000): Promise<Response> {
  const started = Date.now();
  let lastError: unknown;
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status === 200) return res;
      lastError = new Error(`status ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw lastError ?? new Error('timeout');
}

// ------------------------------------------------------------------- tests ---
check('Production configuration: real env accepted; unsafe variants rejected with actionable errors', async () => {
  const realErrors = validateProductionEnv().filter((issue) => issue.severity === 'error');
  if (realErrors.length > 0) {
    return `real environment errors: ${realErrors.map((issue) => issue.variable).join(', ')}`;
  }

  const missingCwd = path.join(process.cwd(), '__phase13_missing_dist__');
  if (fs.existsSync(missingCwd)) return 'fixture path unexpectedly exists';

  const bad = validateProductionEnv({
    NODE_ENV: 'production',
    JWT_SECRET: 'short',
    PORT: 'abc',
    SERVE_STATIC: '1',
    SUPABASE_URL: 'not-a-url',
    RETURN_RESET_TOKEN_IN_DEV: 'true',
  }, missingCwd);

  const errorVars = new Set(bad.filter((issue) => issue.severity === 'error').map((issue) => issue.variable));
  for (const expected of [
    'JWT_SECRET', 'DATABASE_URL', 'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY', 'PORT', 'SERVE_STATIC',
  ]) {
    if (!errorVars.has(expected)) return `missing ${expected} error`;
  }
  if (!bad.some((issue) => issue.variable === 'RETURN_RESET_TOKEN_IN_DEV' && issue.severity === 'warning')) {
    return 'reset-flag warning missing';
  }

  if (shouldExposeResetToken() !== false) return 'production exposes the reset token';
  if (shouldExposeResetToken({ NODE_ENV: 'development' }) !== true) return 'development hides the reset token';
  if (shouldExposeResetToken({ NODE_ENV: 'production', RETURN_RESET_TOKEN_IN_DEV: 'true' }) !== false) {
    return 'RETURN_RESET_TOKEN_IN_DEV overrides production suppression';
  }
  return true;
});

check('Static SPA: root and deep links serve index with no-store; hashed assets are immutable', async () => {
  const root = await get('/');
  if (root.status !== 200) return `/ returned ${root.status}`;
  if (!/text\/html/.test(root.headers.get('content-type') ?? '')) {
    return `root content-type ${root.headers.get('content-type')}`;
  }
  if (!root.text.includes('<div id="root">')) return 'root HTML has no React mount point';
  if (!(root.headers.get('cache-control') ?? '').includes('no-store')) {
    return `root cache-control ${root.headers.get('cache-control')}`;
  }

  const deep = await get('/portal/deep/link');
  if (deep.status !== 200 || !deep.text.includes('<div id="root">')) {
    return `deep link returned ${deep.status}`;
  }
  if (!(deep.headers.get('cache-control') ?? '').includes('no-store')) {
    return `deep link cache-control ${deep.headers.get('cache-control')}`;
  }

  const assetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  const asset = fs.readdirSync(assetsDir).find((file) => file.endsWith('.js'));
  if (!asset) return 'no built JavaScript asset found';
  const res = await fetch(`${baseUrl}/assets/${asset}`);
  await res.text();
  if (res.status !== 200) return `asset ${asset} returned ${res.status}`;
  const cache = res.headers.get('cache-control') ?? '';
  if (!cache.includes('immutable') || !cache.includes('max-age=31536000')) {
    return `asset cache-control ${cache}`;
  }
  return true;
});

check('API contract: health 200, unknown API JSON 404, anonymous admin 401, no-store and request-id', async () => {
  const health = await get('/api/health', { 'X-Request-Id': 'phase13-smoke' });
  if (health.status !== 200) return `/api/health returned ${health.status}`;
  if (health.body?.db !== true) return 'health did not confirm the database';
  if (typeof health.body?.uptimeSeconds !== 'number') return 'health has no uptimeSeconds';
  if (!(health.headers.get('cache-control') ?? '').includes('no-store')) {
    return `health cache-control ${health.headers.get('cache-control')}`;
  }
  if (health.headers.get('x-request-id') !== 'phase13-smoke') {
    return `request id not echoed: ${health.headers.get('x-request-id')}`;
  }

  const unknown = await get('/api/definitely-not-real');
  if (unknown.status !== 404 || unknown.body?.code !== 'NOT_FOUND') {
    return `unknown API returned ${unknown.status}/${unknown.body?.code}`;
  }
  if (typeof unknown.body?.error !== 'string') return 'unknown API did not return JSON error';

  const admin = await get('/api/admin/overview');
  if (admin.status !== 401 || typeof admin.body?.error !== 'string') {
    return `anonymous admin returned ${admin.status}`;
  }
  if (!(admin.headers.get('cache-control') ?? '').includes('no-store')) {
    return '401 response is cacheable';
  }
  return true;
});

check('Security headers: helmet applied, x-powered-by absent, traversal cannot read env files', async () => {
  const root = await get('/');
  if (root.headers.get('x-powered-by')) return 'x-powered-by is present';
  if (root.headers.get('x-content-type-options') !== 'nosniff') return 'nosniff missing';
  if (!root.headers.get('content-security-policy')) return 'content-security-policy missing';
  if (!root.headers.get('x-frame-options')) return 'x-frame-options missing';
  if (!root.headers.get('strict-transport-security')) return 'HSTS missing';

  const attempts = [
    '/%2e%2e%2fserver%2f.env',
    '/..%2fserver%2f.env',
    '/assets/..%2f..%2fserver%2f.env',
  ];
  for (const attempt of attempts) {
    const res = await fetch(`${baseUrl}${attempt}`);
    const text = await res.text();
    for (const marker of ['DATABASE_URL=', 'JWT_SECRET=', 'SUPABASE_SERVICE_ROLE_KEY=']) {
      if (text.includes(marker)) return `${attempt} leaked ${marker}`;
    }
  }
  return true;
});

check('Compiled entrypoint: dist-server/index.js boots, serves SPA and health, then terminates', async () => {
  const entry = path.resolve(process.cwd(), 'dist-server', 'index.js');
  if (!fs.existsSync(entry)) return 'dist-server/index.js is missing (run build:server)';

  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    SERVE_STATIC: '1',
    PORT: String(port),
  };
  delete env.RUN_AS_SERVER;

  const child = spawn(process.execPath, [entry], {
    cwd: process.cwd(),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  children.add(child);

  let output = '';  const capture = (chunk: Buffer) => {
    output += String(chunk);
    if (output.length > 6000) output = output.slice(-6000);
  };
  child.stdout?.on('data', capture);
  child.stderr?.on('data', capture);

  try {
    const health = await waitForHealth(`http://127.0.0.1:${port}/api/health`);
    const body = await health.json().catch(() => null) as any;
    if (body?.db !== true) return 'compiled entrypoint health did not confirm the database';

    const root = await fetch(`http://127.0.0.1:${port}/`);
    const html = await root.text();
    if (root.status !== 200 || !html.includes('<div id="root">')) {
      return `compiled entrypoint / returned ${root.status}`;
    }
    return true;
  } catch (err: any) {
    return `compiled entrypoint failed: ${err?.message ?? err}${output ? ` | output: ${output.slice(-800)}` : ''}`;
  } finally {
    children.delete(child);
    if (child.exitCode === null) child.kill();
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null) { resolve(); return; }
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
        resolve();
      }, 5000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
  }
});

// ------------------------------------------------------------------ runner ---
const results: string[] = [];
let failures = 0;
for (const testCase of cases) {
  try {
    const ok = await testCase.run();
    results.push(ok === true ? `✓ ${testCase.name}` : `✗ ${testCase.name} — ${ok}`);
    if (ok !== true) failures++;
  } catch (err: any) {
    failures++;
    results.push(`✗ ${testCase.name} — threw: ${err?.message ?? err}`);
  }
}

if (children.size > 0) {
  for (const child of children) {
    try { child.kill(); } catch { /* already gone */ }
  }
}
for (const line of results) console.log(line);
console.log(`\n${cases.length - failures}/${cases.length} passed`);

await new Promise<void>((resolve) => server.close(() => resolve()));
await db.close();
process.exit(failures === 0 ? 0 : 1);
