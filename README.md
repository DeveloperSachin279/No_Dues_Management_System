# No Dues & Academic Clearance Management System

A production-oriented college ERP for semester no-dues and academic clearance, built around a real
Faculty → TG → HOD approval chain. It replaces spreadsheet chasing with audited Excel synchronization,
role-scoped APIs and an immutable decision ledger.

## Roles

| Role | Workspace |
|---|---|
| **HOD** | Department overview, student/clearance supervision, reports and CSV export, audit trail, administration (accounts, imports, broadcast, retention), Excel master data |
| **FACULTY** | Subject × section roster, eligibility inputs via Excel/UI, subject verification/return, student 360 view |
| **TG** | Assigned section/students, TG-owned attendance/fees/dues data via Excel, verify/forward/return/block |
| **STUDENT** | Self-scoped clearance status, subject and dues breakdown, notifications |

Every TG account in the seeded department also holds `FACULTY`, matching the dual-role deployment.

## Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Recharts, React Router (route-level code splitting).
- **Backend:** Node.js 22+, Express, TypeScript, Zod validation, bcrypt, server-issued JWT.
- **Data:** Supabase PostgreSQL (service-role connection) and private Supabase Storage bucket `excel-workbooks`.
- **Excel:** SheetJS-based three-step pipeline (inspect → confirm mapping → transactional apply) with dry-run previews.

## Quick Start (development)

Prerequisites: Node.js **22+**, a Supabase project, and npm.

```bash
npm ci
cp server/.env.example server/.env      # fill in Supabase + JWT values
npm run db:migrate                      # apply 001–008 in order
npm run db:seed                         # demo department for local development only
npm run dev                             # API :5000 + Vite :5173
```

Open `http://localhost:5173`. The Vite dev server proxies `/api` to port 5000.

`db:seed` is **demo data** for development and automated tests. Do not seed a production database;
use real onboarding (below) instead.

### Real institutional onboarding

The production database must start empty (schema only). Master data is loaded from one workbook;
academic marks and TG dues then arrive through faculty/TG Excel uploads, exactly as in live use.

```bash
npm run db:backup                                   # always back up first
npm run db:reset -- --confirm=RESET-DEMO-DATA      # removes all business rows, keeps schema
npm run db:onboard:template                         # headers-only workbook in docs/templates/
# fill the workbook, then dry-run and import:
npm run db:onboard -- --file docs/templates/master-data-template.xlsx --password "ChangeMe#2026" --dry-run
npm run db:onboard -- --file docs/templates/master-data-template.xlsx --password "ChangeMe#2026"
```

Every imported account gets the same temporary password and must rotate it at first login.
The importer refuses a non-empty database and creates no academic records.

### Seeded accounts (development only)

| Account | Password | Notes |
|---|---|---|
| `hod` | `hod123` | HOD |
| `fac001` … `fac009` | `fac123` | FAC002 = TG section A, FAC005 = TG section B, FAC007 = TG for 23AID001–005 |
| `23aid001` … `23aid151` | `student123` | Students (lowercase username) |

Seeded accounts are created with `must_change_password = TRUE`, so a freshly seeded environment forces a
password change at first login. Never leave seed passwords active in a production deployment.

## Production

```bash
npm ci
npm run build                 # Vite client → dist/ and compiled server → dist-server/
NODE_ENV=production npm start # single service serves API + SPA on PORT (default 5000)
```

On Windows PowerShell:

```powershell
$env:NODE_ENV='production'; npm start
```

Production startup validates required secrets, database/storage configuration and the presence of the built
SPA. It fails fast with an actionable error instead of serving a half-configured deployment. `/api/health`
returns 200 only when the database is reachable and 503 otherwise.

Full runbook: **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

## Verification

```bash
npm test            # 211 integration checks (auth, Excel, roles, workflow, reports, admin, concurrency, QA, security)
npm run test:qa     # 21 Excel engine scenarios
npm run test:security # 15 role-abuse/authorization checks
npm run test:deploy # build client+server, then 5 production runtime checks
npm run test:load   # 151 → 310 student load measurement (writes docs/PHASE12_LOAD_RESULTS.json)
npm run test:perf   # latency baseline (writes docs/PHASE11_PERF_RESULTS.json)
npx tsc --noEmit    # static typecheck
```

The integration suites use a real HTTP server and the real Supabase database. They expect the
**demo seed** and are destructive by design; **never run `npm test` against production**.

Real-data end-to-end (uses the deterministic validation fixture, not demo data and not your
institution's data):

```bash
npm run db:reset -- --confirm=RESET-DEMO-DATA
npm run db:onboard -- --file backups/validation/master-data.xlsx --password "Onboard#2026!"
# in another terminal, with the server running on :5055
node --import tsx server/tests/productionE2E.ts       # 42 checks over the real HTTP API
```

The E2E suite uploads 12 real subject×section workbooks plus 2 TG workbooks, then verifies every
dashboard, detail view, recalculation, mapping flow, stale protection, the full subject → TG → HOD
workflow, notifications, audit, reports/CSV, admin actions, authorization boundaries and import history.
Reset and re-onboard between runs because a run rotates passwords and changes workflow state.

## Project Layout

```
server/
  index.ts              Express app, static SPA hosting, lifecycle
  config/               environment loading + production validation
  middleware/           JWT authentication and role guards
  routes/               auth, faculty, tg, hod, student, clearance, reports, audit,
                        notifications, admin, excel
  services/             Excel engine, eligibility, audit, notifications, logging
  db/                   Postgres adapter, migrations 001–008, seed, verification
  tests/                integration, QA, security, load, perf and deployment suites
src/
  pages/                role workspaces (HOD, faculty, TG, student, admin, notifications)
  components/           shared UI
  lib/                  API client and auth context
docs/                   phase reports, deployment runbook, measured artifacts
```

## Documentation

- [Production readiness assessment](docs/PRODUCTION_READINESS.md)
- [System architecture](ARCHITECTURE.md)
- [Deployment runbook](docs/DEPLOYMENT.md)
- [Phase 13 — deployment & operations](docs/PHASE13_REPORT.md)
- [Phase 12 — QA, security & load](docs/PHASE12_REPORT.md)
- [Phase 11 — hardening, admin & performance](docs/PHASE11_REPORT.md)
- Phase reports for 0–10 live in `docs/`.

## Known Deployment Blockers

- **Master-data onboarding is CLI-only.** There is no HOD upload screen for the institution workbook; run
  `db:onboard` from a trusted operator host. Faculty/TG academic data is uploaded in the UI as normal.
- **Self-service password-reset email is not configured.** Production never returns the reset token; use the
  HOD admin reset flow until transactional email is added.
- **No browser E2E suite.** API, database, build and runtime are tested; rendered-page automation is not.
- **No certificate issuance.** The workflow ends at HOD approval/form forwarding, not PDF certificate generation.
- **JWT is stored in `localStorage`.** Moving to httpOnly cookies is a documented hardening item.
- **Rate limiting is per process.** Multi-instance deployments need a shared limiter store.
