# PHASE 13 REPORT — Production Build, Deployment & Operations

Date: 2026-11-11 · Status: COMPLETE
Deployment gate: **5/5** · Full regression: **205/205** · Typecheck: **clean**
Production artifact: **built and exercised locally against the real Supabase database**

## 1. What Was Implemented

### Compiled production server
- New `tsconfig.server.json` compiles `server/**/*.ts` (excluding tests and legacy) to `dist-server/` with
  NodeNext ESM output and source maps. Imports already used `.js` specifiers, so no source rewrites were needed.
- `npm run build` now produces **both** artifacts:
  - `dist/` — Vite client build;
  - `dist-server/` — compiled API/ops server.
- `npm start` runs `node dist-server/index.js`. `tsx` remains a development/test tool rather than a production
  runtime dependency.
- Compiled ops entrypoints: `npm run db:migrate:prod` and `npm run db:seed:prod`.

### Single-service static hosting (`server/index.ts`)
- In production (or `SERVE_STATIC=1`), Express serves the Vite build:
  - `/assets/*` → `Cache-Control: public, max-age=31536000, immutable` (content-hashed filenames);
  - `index.html` and every SPA deep-link fallback → `Cache-Control: no-store`;
  - unknown `/api/*` paths still return JSON `404 NOT_FOUND` **before** the SPA fallback.
- Startup fails fast if `SERVE_STATIC=1` but `dist/index.html` is missing.
- CORS is no longer enabled by a localhost default in production; it is enabled only for an explicit
  `CLIENT_ORIGIN` allow-list (split frontend/API deployments).
- `TRUST_PROXY` parsing is defensive; invalid values fall back to 1 in development and are rejected in production.

### Production environment validation (`server/config/validateEnv.ts`)
`assertProductionEnv()` runs before the DB pool opens and rejects:
- missing, short (<32 chars) or placeholder `JWT_SECRET`;
- missing database configuration (`DATABASE_URL` or `SUPABASE_URL` + `SUPABASE_DB_PASSWORD`);
- missing/invalid `SUPABASE_URL`, missing/short service-role key;
- invalid `PORT` or `TRUST_PROXY`;
- `CLIENT_ORIGIN=*` or malformed origins;
- `SERVE_STATIC=1` without a built `dist/index.html`.

It returns **warnings** (logged, non-fatal) for `RETURN_RESET_TOKEN_IN_DEV=true` and `LOG_LEVEL=debug`.

### Readiness and lifecycle
- `/api/health` now returns **200** only when `SELECT 1` succeeds and **503** when the database is unreachable,
  with `uptimeSeconds` for monitoring. It remains public.
- Existing graceful SIGINT/SIGTERM shutdown (server close → pool close, 10 s force timeout) is retained.

### Auth hardening
- `shouldExposeResetToken()` returns true only outside production. The raw reset token is **never** returned in a
  production API response, even if `RETURN_RESET_TOKEN_IN_DEV=true` is set. Unit-proven in the deployment suite.
- Self-service reset delivery (SMTP) remains a documented go-live blocker; the HOD admin reset flow works.

### Ops bug found and fixed
Verifying the compiled seed exposed a real bug: the “database already seeded” early-return path called
`pool.end()` and then the outer `finally` called it again, producing `Called end on pool more than once` and
**exit code 1** despite correctly skipping. Removed the inner `pool.end()`; `npm run db:seed:prod` now skips
cleanly with exit 0.

### Documentation
- `README.md` — system overview, roles, stack, development quick start, production commands, verification gates,
  seeded accounts, layout and known blockers.
- `ARCHITECTURE.md` — rewritten from the stale SQLite/three-role design to the shipped four-role
  PostgreSQL/Supabase architecture, workflow states, Excel pipeline, security model and repository layout.
- `docs/DEPLOYMENT.md` — variables, first deployment, nginx + systemd examples, health/verification, operations,
  backup/restore, rollback, security checklist, go-live blockers.
- `server/.env.example` — complete production template with no real secrets.
- `package.json` — Node ≥22 engine declaration and build/start/prod-ops/deploy-test scripts.
- `.gitignore` — `dist-server/` ignored like `dist/`.

## 2. Database Changes

**No schema or migration changes in Phase 13.** No new tables, columns or indexes.

- `npm run db:migrate:prod` replayed the tracker and confirmed all eight migrations already applied
  (001–008), exit 0.
- `npm run db:seed:prod` confirmed idempotent skip on the populated database, exit 0 after the pool fix.
- The deployment smoke suite performed **no writes** (no login, no reset request, no import). The full regression
  ran its normal destructive fixtures and cleanup; workflow counts returned to the 151-student baseline, and
  audited import history remains append-only as documented in Phase 12.

## 3. Tests Run (actual results)

### Deployment smoke — `server/tests/deployment.test.ts` via `npm run test:deploy` → **5/5 passed**
Real production build, real Supabase database, ephemeral HTTP port.

| Check | Result |
|---|---|
| Production config: real env accepted; unsafe variant reports `JWT_SECRET`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PORT`, `SERVE_STATIC`; reset-flag warning; production suppresses reset token even when the flag is set | ✓ |
| SPA: `/` and `/portal/deep/link` return built HTML with `no-store`; hashed JS asset returns `immutable, max-age=31536000` | ✓ |
| API: `/api/health` 200 + `db:true` + uptime; unknown API 404 JSON; anonymous admin 401 JSON; `no-store`; `X-Request-Id` echoed | ✓ |
| Security: no `X-Powered-By`, `nosniff`, CSP, frame protection, HSTS; three encoded traversal attempts leak no env markers | ✓ |
| Compiled entrypoint: `node dist-server/index.js` boots from `dist-server/`, serves `/api/health` and `/`, then terminates | ✓ |

### Build and static gates
- `npx tsc --noEmit` → **clean**.
- `npm run build` → **success**:
  - client built in ~20.5 s; entry `300.76 kB` / `93.93 kB gzip`; no chunk-size warning;
  - `tsc -p tsconfig.server.json` → clean, `dist-server/index.js` emitted.
- `npm run db:migrate:prod` → all 8 migrations already applied, exit 0.
- `npm run db:seed:prod` → “Database already has 161 users. Skipping seed”, exit 0.

### Full regression — `npm test` → **205/205 passed**, exit 0
| Suite | Passed |
|---|---:|
| auth | 24/24 |
| Excel | 22/22 |
| faculty | 11/11 |
| TG | 15/15 |
| HOD | 14/14 |
| student | 9/9 |
| clearance | 21/21 |
| reports | 16/16 |
| notifications | 15/15 |
| admin | 18/18 |
| concurrency | 4/4 |
| Excel QA | 21/21 |
| security | 15/15 |
| **Total** | **205/205** |

The Phase 12 load suite was not rerun in Phase 13; its measured artifact remains
`docs/PHASE12_LOAD_RESULTS.json` (151 → 310 students, 160/150-row imports, clean 151 restore).

## 4. Files Changed

| File | Change |
|---|---|
| `server/index.ts` | Production static SPA hosting, cache policy, CORS default, readiness 503, startup validation and warnings |
| `server/config/validateEnv.ts` | **New** production env validator/asserter |
| `server/routes/auth.routes.ts` | `shouldExposeResetToken()`; production never returns reset tokens |
| `server/db/pgSeed.ts` | Fixed double `pool.end()` on idempotent skip (exit 1 → 0) |
| `server/tests/deployment.test.ts` | **New** 5-check production runtime/deploy smoke suite |
| `tsconfig.server.json` | **New** compiled server build config |
| `package.json` | Build/start/prod-ops/deploy scripts, Node ≥22 engine |
| `.gitignore` | Ignore `dist-server/` |
| `server/.env.example` | **New** production environment template |
| `README.md` | **New** project/quick-start/verification overview |
| `ARCHITECTURE.md` | Rewritten to the shipped Postgres/4-role architecture (was legacy SQLite/3-role) |
| `docs/DEPLOYMENT.md` | **New** deployment and operations runbook |
| `docs/PHASE13_REPORT.md` | **New** this report |

## 5. Go-Live Assessment

The application is **deployable as a single Node service** and the production artifact is verified locally against
the real Supabase database. A public host/domain was **not** provisioned in this environment, so this phase does
not claim a live cloud deployment.

### Required before public go-live
1. Provision the host, DNS and TLS certificate; configure nginx/systemd from the runbook.
2. Set production secrets (`JWT_SECRET` ≥32 random chars, `DATABASE_URL`, `SUPABASE_*`) and file permissions.
3. Apply migrations, seed once, build, start, and run the post-deploy verification commands.
4. Rotate every seeded password; `must_change_password` is already enforced for freshly seeded users.
5. Decide the password-reset delivery path: configure transactional email, or formally use HOD admin resets.
6. Enable and test Supabase backups/PITR; decide whether to back up the `excel-workbooks` storage bucket.
7. Configure log shipping and alerts for `/api/health`, 5xx rate and process restarts.

### Known limitations (unchanged or newly explicit)
| Item | Note |
|---|---|
| No public deployment performed | Build/runtime tested locally; host provisioning remains an ops step. |
| No SMTP reset delivery | Production suppresses the token; self-service reset cannot complete without email. |
| No browser E2E | API/DB/build/runtime covered; rendered-page automation is outstanding. |
| Token in `localStorage` | httpOnly-cookie migration remains a hardening item. |
| Per-process rate limits | Single instance until a shared limiter store is configured. |
| No certificate issuance | Workflow ends at HOD approval/form forwarding. |
| In-app notifications only | No email/SMS/push. |
| Inline heavy work | Excel apply/recalculation run in-request; no job queue. |
| Sequential load evidence | Phase 12 is single-client latency, not concurrent throughput. |
| Docker artifact | Not provided/tested because Docker is unavailable in this environment; native + systemd/nginx is documented. |
| Test residue | Audited imports cannot be deleted (append-only audit ledger). |
| No separate ADMIN role | HOD remains the most privileged role. |

## 6. Final Phase Status

Phases 0–13 are complete. The delivery now has:
- a 205-check regression gate plus dedicated QA, security, load, performance and deployment suites;
- a compiled, fail-fast production build with a single-service SPA deployment path;
- real Supabase PostgreSQL/Storage integration, audited Excel imports and a verified role/workflow model;
- measured 310-student behavior and an operations runbook with explicit go-live conditions.

No Phase 14 exists in the plan. Remaining work is operational (host provisioning, SMTP decision, backups,
monitoring) and the documented product hardening items.
