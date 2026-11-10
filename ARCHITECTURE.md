# System Architecture

The No Dues & Academic Clearance Management System is a four-role college ERP backed by Supabase PostgreSQL.
This document describes the implemented production architecture. The legacy SQLite/three-role prototype is kept
only under `server/_legacy/` and `src/_legacy/` for operational reference and is not mounted.

## 1. Runtime Topology

```
Browser (React 18 + Vite build)
        │  HTTPS, Bearer JWT
        ▼
Reverse proxy / TLS
        │
        ▼
Node.js service (Express)
  ├── /api/auth|faculty|tg|hod|student|clearance|reports|audit|notifications|admin|excel
  ├── /api/health                     readiness (SELECT 1; 200/503)
  ├── /assets/*                       immutable hashed Vite assets
  └── *                               index.html SPA fallback (no-store)
        │
        ├── Supabase PostgreSQL (pg pool, TLS, transactions, advisory locks)
        └── Supabase Storage, private bucket `excel-workbooks`
```

One Node process serves both the API and the SPA by default (`SERVE_STATIC=1` in production). A split frontend
deployment is supported with `SERVE_STATIC=0` + `CLIENT_ORIGIN`. The browser never receives the Supabase
service-role key; all database and Storage access is server-side.

## 2. Roles and Authority

| Role | Scope |
|---|---|
| **HOD** | Department-wide reads, final approvals/form forwarding, reports/CSV, audit, administration (users, imports, settings, broadcast, retention), HOD Excel scopes |
| **FACULTY** | Assigned `subject × section` only; subject data entry, verification/return, student 360 within scope |
| **TG** | Assigned section(s) and/or explicit students; TG-owned overall data, verify/forward/return/block |
| **STUDENT** | Self only; derived clearance status and notifications |

Roles are additive. Seeded TG accounts (`FAC002`, `FAC005`, `FAC007`) also hold `FACULTY`, so they can use both
workspaces. Authority is never trusted from the JWT: `requireAuth` re-fetches roles and account status from the
database (60 s identity cache), and route-level guards re-check the actual resource relationship:

- faculty writes require a `faculty_subject_assignments` row for that subject × section;
- TG writes require a `tg_section_assignments` or `tg_student_assignments` row for the active session;
- students can only read their own student id;
- HOD-only administration routes are mounted behind `requireRole('HOD')`.

## 3. Data Model

Migrations live in `server/db/migrations/` and are applied in lexical order (`_migrations` tracks them).

| Area | Tables |
|---|---|
| Identity | `users`, `roles`, `user_roles`, `faculty_profiles`, `password_reset_tokens`, `system_settings` |
| Academic structure | `departments`, `academic_sessions`, `semesters`, `sections`, `subjects`, `students` |
| Assignments | `faculty_subject_assignments`, `tg_section_assignments`, `tg_student_assignments` |
| Academic inputs | `mst_records`, `assignment_records`, `attendance_sessions`, `attendance_records`, `student_subject_records` |
| Eligibility | `eligibility_policies`, `eligibility_policy_versions`, `eligibility_results` |
| Clearance workflow | `subject_clearances`, `tg_clearances`, `hod_approvals`, `approval_actions` |
| TG overall data | `tg_student_records` (ERP attendance, fees, library/hostel/transport/other dues, remarks) |
| Excel engine | `excel_imports`, `excel_import_sheets`, `excel_import_changes`, `excel_column_mappings` |
| Audit / comms | `audit_logs`, `notifications`, `no_dues_certificates`, `remedial_records` |

Important invariants:

- `subject_clearances` is unique per `(student_id, subject_id)`; `tg_clearances` and `hod_approvals` per
  `(student_id, session_id)`.
- Student overall status is **derived on read** from the HOD stage; it is not a persisted mutable column.
- `approval_actions` is an append-only ledger of every workflow action, including `STALE_MARKED`.
- `audit_logs` is append-only via database triggers (`trg_audit_block_update`,
  `trg_audit_block_delete`); even the service role cannot update/delete it. `import_ref` links audited imports,
  so those import rows cannot be deleted either.

## 4. Clearance Workflow

```
Faculty data ──▶ FACULTY subject stage ──▶ TG overall stage ──▶ HOD decision
                 per student × subject      per student × session  per student × session
```

**Faculty stage:** `NOT_STARTED`, `DATA_PENDING`, `DATA_AVAILABLE`, `PENDING_VERIFICATION`, `VERIFIED`,
`RETURNED_FOR_CORRECTION`, `FORWARDED`, `BLOCKED`.

**TG stage:** `NOT_STARTED`, `PENDING_VERIFICATION`, `VERIFIED`, `RETURNED_FOR_CORRECTION`, `FORWARDED`,
`BLOCKED`.

**HOD stage:** `PENDING`, `APPROVED`, `REJECTED`, `RETURNED_FOR_CORRECTION`, `BLOCKED`, `FORM_FORWARDED`,
`CERTIFICATE_ISSUED`.

Rules enforced server-side:

- faculty `RETURN` requires remarks; all transitions are validated against the current stage;
- TG `FORWARD` requires all assigned subjects to be in a cleared stage; `RETURN`/`BLOCK` require remarks;
- HOD approval requires the TG stage to be `FORWARDED`; HOD is authoritative;
- duplicate/concurrent submissions are serialized with row locks and return documented `409` codes
  (`HOD_DECISION_LOCKED`, `NOT_VERIFIED`, `ALREADY_VERIFIED`);
- every transition writes an `approval_actions` row, an `audit_logs` row and role-scoped notifications.

## 5. Excel Synchronization

The Excel pipeline is the primary data-entry path for faculty and TG; there is no duplicate manual-entry screen.

1. **Upload** (`POST /api/excel/faculty/upload`, `POST /api/excel/tg/upload`)
   - role and assignment guard before file handling;
   - workbook stored in Supabase Storage, SHA-256 hashed, inspected sheet-by-sheet;
   - header aliases propose a mapping; unknown columns set `AWAITING_MAPPING`.
2. **Mapping** (`POST /api/excel/imports/:id/mapping`)
   - uploader or HOD confirms unresolved columns; mapping is persisted for future workbooks with the same header
     signature.
3. **Preview** (`GET /api/excel/imports/:id/preview`)
   - dry-run field-level change plan with new/changed/unchanged/invalid/conflict/missing counts.
4. **Apply** (`POST /api/excel/imports/:id/apply`)
   - transactional, set-based apply with `pg_advisory_xact_lock` on the target;
   - revalidates rows at apply time, writes `excel_import_changes` and audit entries;
   - refreshes subject aggregates and eligibility;
   - marks already-verified records stale and records `STALE_MARKED`.

Faculty imports only touch faculty-owned subject fields; TG imports only touch TG-owned overall fields. Ownership
is enforced for detail, mapping, preview, apply and history.

## 6. Eligibility Engine

`eligibility_results` is a computed snapshot per student × subject pinned to an
`eligibility_policy_versions` row. Inputs are MST marks, assignment completion and attendance. The engine:

- recalculates after Excel applies and relevant manual changes;
- stores the final MST marks, attendance %, assignment counts, status and deficient criteria JSON;
- preserves the policy version used at calculation time;
- never fabricates missing data: incomplete inputs remain `DATA_PENDING`/`DATA_AVAILABLE`.

## 7. Authentication & Security

- **Passwords:** bcrypt; seeded accounts start with `must_change_password = TRUE`.
- **Sessions:** server-issued HS256 JWT (7-day TTL) containing identity only. Roles/status are refreshed from the
  DB on every request path via a short identity cache, so revocation takes effect quickly.
- **Forced rotation:** `must_change_password` blocks every route except `/api/auth/change-password`.
- **Reset:** hashed, single-use, 30-minute tokens. Production never returns the raw token; email delivery is not
  configured yet, so use the HOD admin reset flow.
- **Transport/headers:** Helmet (CSP, HSTS, nosniff, frame protection), no `X-Powered-By`, `no-store` on all API
  responses, explicit CORS allow-list only.
- **Rate limits:** global 300/min/IP plus 40/15 min on credential endpoints (in-process; single-instance).
- **Validation:** Zod at route boundaries; parameterized SQL everywhere; no dynamic SQL interpolation of input.
- **Audit:** login success/failure, password changes/resets, workflow actions, imports, admin writes and settings
  changes are recorded append-only.

## 8. Production Build & Operations

- `npm run build` → Vite `dist/` + compiled `dist-server/`.
- `npm start` → `node dist-server/index.js` (Node ≥22).
- Production startup validates secrets, database/storage configuration and the built SPA; it fails fast instead of
  serving a half-configured deployment.
- `/api/health` is a readiness probe (200 ready, 503 DB unreachable).
- Secrets come from `server/.env` or the platform environment; the service-role key is server-only.
- Deployment, backup/restore, rollback, nginx/systemd examples and go-live checks are in
  [DEPLOYMENT.md](docs/DEPLOYMENT.md).

## 9. Repository Layout

```
server/
  index.ts              Express app, static SPA, health, lifecycle
  config/               env loading + production validation
  middleware/           JWT auth, identity refresh, role guards
  routes/               11 route modules (auth → excel)
  services/             excelEngine/, eligibility, audit, notifications, logging
  db/                   adapter, migrations 001–008, seed, verification
  tests/                integration, QA, security, load, perf, deployment
  _legacy/              unmounted SQLite prototype (rollback reference)
src/
  pages/                role workspaces + admin + notifications
  components/           shared UI
  lib/                  API client and auth state
docs/                   phase reports, deployment runbook, measured artifacts
```

## 10. Related Documentation

- [README](README.md) — quick start, roles, verification commands
- [Deployment runbook](docs/DEPLOYMENT.md)
- [Phase 13 report](docs/PHASE13_REPORT.md) — production build/deployment verification
- [Phase 12 report](docs/PHASE12_REPORT.md) — QA, security matrix, 310-student load
