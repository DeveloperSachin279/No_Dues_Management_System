/**
 * Phase 11 performance measurement — real HTTP against the real database.
 *
 * Sequential request latency for the read-heavy endpoints used by the HOD,
 * faculty, TG and student workspaces. Each request is a full network round trip
 * through Express, auth, SQL and JSON serialisation. Results are printed and
 * written to docs/PHASE11_PERF_RESULTS.json for the phase report.
 *
 * Run: npm run test:perf
 * Optional: PERF_ITERATIONS=50 npm run test:perf
 */
import http from 'http';
import fs from 'fs';
import path from 'path';
import { AddressInfo } from 'net';
import { performance } from 'perf_hooks';
import db from '../db/db.js';

process.env.RUN_AS_SERVER = '0';
const { createServer } = await import('../index.js');
const app = await createServer();
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const ITERATIONS = Math.max(10, Number(process.env.PERF_ITERATIONS || 30));
const WARMUP = Math.max(1, Number(process.env.PERF_WARMUP || 3));
const P95_BUDGET_MS = Number(process.env.PERF_P95_BUDGET_MS || 2000);

interface Scenario { name: string; path: string; auth: boolean }
const scenarios: Scenario[] = [
  { name: 'health', path: '/api/health', auth: false },
  { name: 'hod_overview', path: '/api/hod/overview', auth: true },
  { name: 'hod_students', path: '/api/hod/students', auth: true },
  { name: 'reports_overview', path: '/api/reports/overview', auth: true },
  { name: 'reports_students', path: '/api/reports/students?limit=50', auth: true },
  { name: 'admin_overview', path: '/api/admin/overview', auth: true },
  { name: 'notifications', path: '/api/notifications?limit=20', auth: true },
  { name: 'notifications_unread', path: '/api/notifications/unread-count', auth: true },
];

async function login(identifier: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.token) {
    throw new Error(`perf login failed for ${identifier}: ${res.status} ${JSON.stringify(body)}`);
  }
  return body.token as string;
}

const token = await login('hod', 'hod123');

async function call(scenario: Scenario): Promise<{ ms: number; status: number; bytes: number }> {
  const headers: Record<string, string> = {};
  if (scenario.auth) headers.Authorization = `Bearer ${token}`;
  const started = performance.now();
  const res = await fetch(`${baseUrl}${scenario.path}`, { headers });
  const text = await res.text();
  return { ms: performance.now() - started, status: res.status, bytes: Buffer.byteLength(text) };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))];
}

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  return {
    min: Number(sorted[0].toFixed(2)),
    p50: Number(percentile(sorted, 50).toFixed(2)),
    p95: Number(percentile(sorted, 95).toFixed(2)),
    p99: Number(percentile(sorted, 99).toFixed(2)),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    mean: Number((sum / sorted.length).toFixed(2)),
  };
}

const results: Array<{
  name: string;
  path: string;
  iterations: number;
  status_ok: boolean;
  response_bytes: number;
  latency_ms: ReturnType<typeof stats>;
}> = [];

let failures = 0;

for (const scenario of scenarios) {
  for (let i = 0; i < WARMUP; i++) {
    const warm = await call(scenario);
    if (warm.status !== 200) {
      console.error(`✗ ${scenario.name} warm-up returned ${warm.status}`);
      failures++;
    }
  }

  const samples: number[] = [];
  let bytes = 0;
  let statusOk = true;
  const statuses = new Set<number>();
  for (let i = 0; i < ITERATIONS; i++) {
    const result = await call(scenario);
    statuses.add(result.status);
    if (result.status !== 200) statusOk = false;
    samples.push(result.ms);
    bytes = result.bytes;
  }
  if (!statusOk) {
    failures++;
    console.error(`✗ ${scenario.name} statuses: ${Array.from(statuses).join(', ')}`);
  }

  const latency = stats(samples);
  results.push({
    name: scenario.name,
    path: scenario.path,
    iterations: ITERATIONS,
    status_ok: statusOk,
    response_bytes: bytes,
    latency_ms: latency,
  });

  console.log(
    `${statusOk ? '✓' : '✗'} ${scenario.name.padEnd(22)} ` +
    `p50 ${String(latency.p50).padStart(7)} ms · p95 ${String(latency.p95).padStart(7)} ms · ` +
    `p99 ${String(latency.p99).padStart(7)} ms · mean ${String(latency.mean).padStart(7)} ms · ${bytes} B`
  );
}

const overBudget = results.filter((r) => r.latency_ms.p95 > P95_BUDGET_MS);
console.log(`\n${scenarios.length - failures}/${scenarios.length} endpoints returned 200 for every sample.`);
console.log(`Iterations per endpoint: ${ITERATIONS} (warm-up ${WARMUP}) · p95 budget: ${P95_BUDGET_MS} ms.`);
if (overBudget.length > 0) {
  console.log(`P95 budget exceeded by: ${overBudget.map((r) => `${r.name} (${r.latency_ms.p95} ms)`).join(', ')}`);
}

const report = {
  generated_at: new Date().toISOString(),
  runtime: { node: process.version, platform: process.platform, arch: process.arch },
  iterations: ITERATIONS,
  warmup: WARMUP,
  p95_budget_ms: P95_BUDGET_MS,
  endpoints: results,
};
const outPath = path.resolve(process.cwd(), 'docs', 'PHASE11_PERF_RESULTS.json');
fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`Results written to ${path.relative(process.cwd(), outPath)}.`);

await new Promise<void>((resolve) => server.close(() => resolve()));
await db.close();
process.exit(failures === 0 ? 0 : 1);
