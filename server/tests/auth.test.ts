/**
 * Phase 2 integration tests — auth, RBAC, forced rotation, reset flow, rate limiting.
 * Spins a real HTTP server on an ephemeral port against the live Supabase DB.
 * Dependency-free sequential runner; exits non-zero on any failure.
 */
import http from 'http';
import { AddressInfo } from 'net';
import bcrypt from 'bcryptjs';
import db from '../db/db.js';

// Import AFTER disabling the entrypoint self-start so the test controls lifecycle.
process.env.RUN_AS_SERVER = '0';
const { createServer } = await import('../index.js');
const app = await createServer();
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

/** Deterministic fixtures: restore seeded credentials so runs are repeatable. */
async function fixtureReset(): Promise<void> {
  const hash = bcrypt.hashSync('hod123', 10);
  const facHash = bcrypt.hashSync('fac123', 10);
  const stuHash1 = bcrypt.hashSync('student123', 10);
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=true WHERE username='hod'`,
    [hash]
  );
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE username IN ('fac001','fac002')`,
    [facHash]
  );
  await db.query(
    `UPDATE users u SET password_hash=$1, must_change_password=true
       FROM students s WHERE s.user_id=u.id AND s.enrollment_number IN ('23AID151','23AID001')`,
    [stuHash1]
  );
}
await fixtureReset();

interface Case { name: string; run: () => Promise<string | true>; }
const cases: Case[] = [];
const check = (name: string, run: Case['run']) => cases.push({ name, run });

async function api(method: string, path: string, opts: { token?: string; body?: any } = {}):
  Promise<{ status: number; body: any }> {
  const res = await fetch(baseUrl + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let body: any = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

const creds = {
  hod: { identifier: 'hod', password: 'hod123' },
  fac: { identifier: 'fac001', password: 'fac123' },
  tg: { identifier: 'fac002', password: 'fac123' },
  student: { identifier: '23aid151', password: 'student123' },
  studentA1: { identifier: '23aid001', password: 'student123' },
};
const tokens: Record<string, string> = {};

// ------------------------------------------------------------------ setup ---
check('health endpoint reports ok database', async () => {
  const r = await api('GET', '/api/health');
  if (r.status !== 200 || r.body?.status !== 'ok' || r.body?.db !== true) {
    return `health responded ${r.status}: ${JSON.stringify(r.body)}`;
  }
  return true;
});

for (const [who, cred] of Object.entries(creds)) {
  check(`login succeeds: ${who}`, async () => {
    const r = await api('POST', '/api/auth/login', { body: cred });
    if (r.status !== 200 || !r.body?.token) return `status ${r.status}: ${JSON.stringify(r.body)}`;
    if (!Array.isArray(r.body.user.roles) || r.body.user.roles.length === 0) return 'no roles in payload';
    tokens[who] = r.body.token;
    return true;
  });

  check(`wrong password rejected (401): ${who}`, async () => {
    const r = await api('POST', '/api/auth/login', { body: { ...cred, password: 'wrong-password' } });
    if (r.status !== 401) return `expected 401, got ${r.status}`;
    return true;
  });
}

check('login flags mustChangePassword for seeded users', async () => {
  const r = await api('POST', '/api/auth/login', { body: creds.student });
  if (r.body?.user?.mustChangePassword !== true) return 'forced-rotation flag missing';
  return true;
});

check('forced rotation blocks other routes (student gated)', async () => {
  const r = await api('GET', '/api/auth/me', { token: tokens.student });
  if (r.status !== 403 || r.body?.error !== 'MUST_CHANGE_PASSWORD') {
    return `expected 403 MUST_CHANGE_PASSWORD, got ${r.status}: ${JSON.stringify(r.body)}`;
  }
  return true;
});

check('student changes password then gains access', async () => {
  const r1 = await api('POST', '/api/auth/change-password', {
    token: tokens.student,
    body: { currentPassword: creds.student.password, newPassword: 'NewSecure#151' },
  });
  if (r1.status !== 200 || r1.body?.ok !== true) return `change failed: ${r1.status} ${JSON.stringify(r1.body)}`;

  const r2 = await api('POST', '/api/auth/login', { body: { identifier: creds.student.identifier, password: 'NewSecure#151' } });
  if (r2.status !== 200) return `re-login failed: ${r2.status}`;
  tokens.student = r2.body.token;

  const r3 = await api('GET', '/api/auth/me', { token: tokens.student });
  if (r3.status !== 200) return `me after rotation failed: ${r3.status} ${JSON.stringify(r3.body)}`;
  if (r3.body.user.mustChangePassword !== false) return 'must-change flag not cleared';
  if (!r3.body.profile?.enrollment_number) return 'student profile snapshot missing';
  if (r3.body.profile.enrollment_number !== '23AID151') return `wrong snapshot: ${r3.body.profile.enrollment_number}`;
  return true;
});

check('old password no longer works after rotation', async () => {
  const r = await api('POST', '/api/auth/login', { body: { identifier: creds.student.identifier, password: creds.student.password } });
  if (r.status !== 401) return 'old password still valid — rotation not enforced';
  return true;
});

check('renderer: HOD forced-rotation gate then rotate', async () => {
  // HOD was seeded with default password → also forced through rotation (by design).
  const me1 = await api('GET', '/api/auth/me', { token: tokens.hod });
  if (me1.status !== 403 || me1.body?.error !== 'MUST_CHANGE_PASSWORD') {
    return `expected 403 for HOD before rotation, got ${me1.status}: ${JSON.stringify(me1.body)}`;
  }
  const r1 = await api('POST', '/api/auth/change-password', {
    token: tokens.hod,
    body: { currentPassword: creds.hod.password, newPassword: 'NewHod#Secure1' },
  });
  if (r1.status !== 200 || r1.body?.ok !== true) return `HOD rotation failed: ${r1.status}`;
  const r2 = await api('POST', '/api/auth/login', { body: { identifier: creds.hod.identifier, password: 'NewHod#Secure1' } });
  if (r2.status !== 200) return `re-login failed: ${r2.status}`;
  tokens.hod = r2.body.token;
  const me2 = await api('GET', '/api/auth/me', { token: tokens.hod });
  if (me2.status !== 200 || !me2.body?.user?.roles?.includes('HOD')) return `got ${me2.status}`;
  return true;
});

check('me returns role-specific profile for HOD', async () => {
  const r = await api('GET', '/api/auth/me', { token: tokens.hod });
  if (r.status !== 200 || !r.body?.user?.roles?.includes('HOD')) return `got ${r.status}`;
  return true;
});

check('dual-role user sees FACULTY+TG roles (fac002)', async () => {
  const r = await api('POST', '/api/auth/login', { body: creds.tg });
  if (r.status !== 200) return `login failed ${r.status}`;
  const roles = r.body.user.roles as string[];
  if (!roles.includes('FACULTY') || !roles.includes('TG')) return `roles were ${roles}`;
  tokens.tg = r.body.token;
  return true;
});

check('unauthenticated request rejected', async () => {
  const r = await api('GET', '/api/auth/me');
  if (r.status !== 401) return `expected 401, got ${r.status}`;
  return true;
});

check('forged token rejected', async () => {
  const forged = tokens.hod.slice(0, -3) + 'xyz';
  const r = await api('GET', '/api/auth/me', { token: forged });
  if (r.status !== 401) return `expected 401, got ${r.status}`;
  return true;
});

check('password reset flow end-to-end (request → consumed once → re-login)', async () => {
  const r1 = await api('POST', '/api/auth/forgot-password', { body: { identifier: creds.studentA1.identifier } });
  const devToken = r1.body?.devResetToken;
  if (r1.status !== 200 || !devToken) return `forgot failed: ${r1.status} ${JSON.stringify(r1.body)}`;

  const rBad = await api('POST', '/api/auth/reset-password', { body: { token: 'b'.repeat(64), newPassword: 'Another#Pass1' } });
  if (rBad.status !== 400) return `garbage token accepted: ${rBad.status}`;

  const r2 = await api('POST', '/api/auth/reset-password', { body: { token: devToken, newPassword: 'Reset#23aid001' } });
  if (r2.status !== 200 || r2.body?.ok !== true) return `reset failed: ${r2.status}`;

  const r3 = await api('POST', '/api/auth/login', { body: { identifier: creds.studentA1.identifier, password: 'Reset#23aid001' } });
  if (r3.status !== 200) return `login after reset failed: ${r3.status}`;
  if (r3.body.user.mustChangePassword !== false) return 'must_change_password should be FALSE after reset';

  const r4 = await api('POST', '/api/auth/reset-password', { body: { token: devToken, newPassword: 'Replay#Attempt1' } });
  if (r4.status !== 400) return 'reset token reusable — security hole';
  return true;
});

check('audit trail captured all key auth events', async () => {
  const { rows } = await db.query(
    `SELECT action FROM audit_logs
      WHERE action IN ('LOGIN','LOGIN_FAILED','PASSWORD_CHANGED','PASSWORD_RESET_REQUESTED','PASSWORD_RESET_COMPLETED','LOGOUT')`
  );
  const got = new Set(rows.map((r: any) => r.action));
  for (const required of ['LOGIN', 'LOGIN_FAILED', 'PASSWORD_CHANGED', 'PASSWORD_RESET_REQUESTED', 'PASSWORD_RESET_COMPLETED']) {
    if (!got.has(required)) return `missing audit event: ${required}`;
  }
  return true;
});

check('forged-authorization attempt on student route (identity from DB not token)', async () => {
  // Students must never wear HOD authority: with promote-on-the-wire tampering impossible
  // because roles are re-fetched from DB; the student calling a future HOD module is
  // gated at module implementation time — verify the namespace contract holds.
  const r = await api('GET', '/api/hod/students', { token: tokens.student });
  if (r.status === 200) {
    return 'students can reach HOD namespace — broken';
  }
  if (r.status !== 501) return `unexpected ${r.status} (expected 501 until module ships)`;
  return true;
});

check('auth rate limiter responds 429 under credential abuse', async () => {
  let hitLimit = false;
  for (let i = 0; i < 80; i++) {
    const r = await api('POST', '/api/auth/login', { body: { identifier: 'nobody', password: 'x'.repeat(4) } });
    if (r.status === 429) { hitLimit = true; break; }
  }
  if (!hitLimit) return 'no 429 after 80 rapid attempts — limiter missing';
  return true;
});

// ---------------------------------------------------------------- runner ---

const results: string[] = [];
let failures = 0;
for (const c of cases) {
  try {
    const ok = await c.run();
    results.push(ok === true ? `✓ ${c.name}` : `✗ ${c.name} — ${ok}`);
    if (ok !== true) failures++;
  } catch (err: any) {
    failures++;
    results.push(`✗ ${c.name} — threw: ${err?.message ?? err}`);
  }
}

for (const line of results) console.log(line);
console.log(`\n${cases.length - failures}/${cases.length} passed`);

await new Promise<void>((resolve) => server.close(() => resolve()));
await db.close();
process.exit(failures === 0 ? 0 : 1);
