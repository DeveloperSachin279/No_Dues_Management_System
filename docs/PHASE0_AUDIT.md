# PHASE 0 AUDIT — No Dues Management System

Audit date: 2026-11-06 · Target: production-grade 4-role clearance platform
DB backup taken: `data/nodues.db.bak-phase0` (existing data preserved)

---

## 1. Existing Architecture (verified from source, not docs alone)

| Layer | What exists | Files |
|---|---|---|
| Frontend | React 18 + Vite + TS + Tailwind + lucide-react + recharts. **No React Router** (tab-state SPA), no server-state library, no form lib. | `src/App.tsx` (switch-based tabs), `src/context/AuthContext.tsx`, 21 page files |
| Backend | Express 4 + TypeScript (tsx runtime). Routes: auth, hod, professor, student, excel, reports, notifications, audit. JWT auth + role guards + per-subject professor access check. | `server/index.ts`, `server/middleware/auth.ts`, 8 route files |
| Database | **SQLite via sql.js (WASM)** — entire DB held in memory, exported & debounced-write to `data/nodues.db` every 100ms after any write. Transactions work. | `server/db/connection.ts`, `schema.ts` (357 lines), `seed.ts` |
| Engine | Centralized eligibility engine (attendance/MST/assignments vs per-subject criteria) with failure reasons & extra-assignment workflow. | `server/services/eligibilityEngine.ts` |
| Excel | SheetJS. Rigid-template importer: validate → preview → commit. Supports attendance rows, student enrollment, MST marks. | `server/services/excelService.ts`, `excel.routes.ts` |
| Workflow | Professor forward-no-dues (per student×subject) → HOD finalization (READY/FINALIZED). Aggregate per subject+section. | `professor_forward_nodues`, `professor_subject_forward_log` |
| Tests | One test runner script (`node --import tsx server/tests/index.test.ts`), ~10 cases. | `server/tests/index.test.ts` |

## 2. Current Live Data (from `data/nodues.db`)

- `users`: **111** (1 HOD, 5 PROFESSOR, 105 STUDENT) · `subjects`: 8 (BCS301–BCS307/BAS301, semester 3, session 2026-27)
- `subject_assignments`: 9 (Sem 3, sections A & B) · `student_enrollments`, 127 MST records, 480 assignment submissions, 15 attendance sessions
- `professor_forward_nodues`: 58 forwarded records · `audit_logs` populated
- **No TG role, no tg tables, no passwords except bcrypt default seeds**

## 3. What Works (KEEP — reuse heavily)

1. **Normalization is decent**: users/profile split, criteria-driven eligibility, edit-history tables, audit ledger.
2. **Eligibility engine** — single deterministic service with failure breakdowns; directly reusable as the academic layer of the target engine.
3. **Auth core** — bcrypt + JWT + DB-checked-active user + role guards + professor↔subject/section authorization middleware.
4. **Forward/finalize skeleton** — the professor→HOD chain exists; the target design inserts TG between them (extend, don't rebuild).
5. **Excel validate→preview→commit transaction discipline** and automatic eligibility recalculation after imports.
6. **Frontend design language** (navy/slate ERP look), StatCard/Sidebar/Donut components, six common components.

## 4. What Is Broken / Missing vs. the Target

| # | Gap | Severity | Impact |
|---|---|---|---|
| G1 | **No Teacher Guardian role at all** (no TG profiles, student assignments, TG Excel, verification stage) | CRITICAL | Target workflow faculty→**TG**→HOD impossible |
| G2 | **Excel engine is template-bound**: exact header names (`Roll Number`, `Subject Code`…), first sheet only, no header-position detection, no unknown-column handling, **no manual column mapping**, no per-field diff, no import history, no workbook versioning/hash, no conflict (old-superset) protection, one row-shaped model only | CRITICAL | Cannot accept real heterogeneous faculty workbooks; "resync same workbook" story absent |
| G3 | sql.js persistence model: full-file export + 100ms debounce → crash-window data loss; single writer; no connection pooling; blocks true async/background import design | HIGH | Reliability & concurrency failures at the required scale |
| G4 | No safer “solution-what-should-not-change” protections: no optimistic concurrency, no field-level source attribution (`source: import_id`) | HIGH | Silently overwrite scenario in the master prompt |
| G5 | Roles are a flat column; no multi-role support (faculty ALSO being TG) | HIGH | Dual-role people need 2 accounts today |
| G6 | Frontend: no router, no TanStack Query (refetch/stale bugs), tables lack column visibility/bulk select/serverside pagination | MEDIUM | UX/robustness |
| G7 | No rate limiting, no helmet, JWT default secret fallback, no file-type/size validation on uploads, default passwords shared per-role | MEDIUM | Security |
| G8 | Basic tests only; no Excel-engine tests, no role-abuse tests, no mock concurrency | MEDIUM | No acceptance proof |
| G9 | Deployment/dev story is `concurrently` on localhost only | LOW | Deployment readiness |

## 5. Migration & Implementation Roadmap (phase map → concrete actions)

- **P1 Architecture & DB foundation** — GTG: user decision = **Supabase PostgreSQL + fresh 151-student seed**. Deliver `schema.sql` (Postgres, UUID/serial-free design with proper FKs, uniques, indexes, RLS) + SQLite fallback driver so dev/test never blocks on network. Port + keep working engines.
- **P2 Auth/RBAC** — extend role model to role-assignment table (HOD/FACULTY/TG/STUDENT), dual-role users, Supabase Auth optional vs self-JWT decision after credentials arrive; password reset, rate limiting, helmet.
- **P3 Excel sync engine (the core)** — workbook inspection (header scan, sheet ranking), field dictionary with alias matching, manual mapping UI + persisted mappings, enrollment key matching, per-field diff, import history + file versions + hash, safe upsert, subject-level import lock, TG-owned vs faculty-owned write scope.
- **P4–P7 panels** — Faculty, TG, HOD, Student workspaces on a shared design system (keep current visual language; add router + TanStack Query + dense tables).
- **P8 Clearance chain** — student×subject faculty stage → TG stage → HOD stage with explicit state machine and stale-detection on data change.
- **P9–P11** — notifications from real events, audit hardening, reports from real queries; concurrency (per-subject import locks), performance targets measured.
- **P12 QA** — Excel engine unit tests w/ 21 scenarios from master prompt, role-abuse tests, 151→310 student load test, results recorded honestly.
- **P13 Deploy** — Supabase prod build, Render/Railway backend, environment configs, docs.

## 6. Rule Compliance Check

- ❌ Not deleting anything today; backup created; code additions only so far (gitignore).
- ❌ Existing engines will be **wrapped**, not discarded (eligibility engine is reused directly).
- ✔ Excel-first faculty workflow is treated as the core product, not an add-on.
- ✔ No fake functionality: all dashboard numbers will come from API rows.
