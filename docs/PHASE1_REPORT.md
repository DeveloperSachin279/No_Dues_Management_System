# PHASE 1 REPORT — Architecture & Database Foundation

Date: 2026-11-06 · Status: COMPLETE (with 1 deferred decision → Phase 2)

## 1. What Was Implemented

| Deliverable | State |
|---|---|
| Supabase PostgreSQL provisioned as primary DB | ✅ Applied + verified live |
| Normalized, multi-year-ready schema (35 tables) | ✅ Live |
| Versioned eligibility policies | ✅ Live (v1 active, effective 2026-08-01) |
| TG data model (sections + explicit students, separate TG-owned records) | ✅ Live |
| Excel sync engine persistence (imports, sheets, column mappings, field-level change ledger) | ✅ Live |
| Clearance workflow staging (subject → TG → HOD, distinct stages) | ✅ Live |
| Append-only audit ledger | ✅ Live (trigger-enforced) |
| Supabase Storage bucket `excel-workbooks` (private, 25 MB cap) | ✅ Created |
| Production seed at real scale | ✅ Live |
| Idempotent migration runner + npm scripts | ✅ Working (`db:migrate`, `db:seed`, `db:verify`) |

## 2. Important Files

- `server/db/migrations/001_foundation.sql` — schema (tables, constraints, indexes, RLS, audit triggers)
- `server/db/migrations/002_harden_grants.sql` — privilege revocation from anon/authenticated
- `server/db/migrate.ts` · `pgSeed.ts` · `verify.ts` · `phasedReport.ts` · `checkAnon.ts`
- `server/db/adapters/postgres.ts` · `db.ts` · `resolveConnection.ts`
- `server/config/env.ts` — robust env loading for scripts
- `server/.env` — credentials (gitignored)
- `docs/PHASE0_AUDIT.md` — prior-phase audit

## 3. Database Changes (live state)

- **35 tables** (incl. `mst_records`, `assignment_records`, `attendance_*`, `student_subject_records`, `eligibility_results`, `subject_clearances`, `tg_clearances`, `hod_approvals`, `approval_actions`, `excel_imports` family, `notifications`, `audit_logs`, `system_settings`…)
- **87 indexes**, unique constraints enforced (verified by duplicate-insert rejection)
- **RLS enabled on all 35 tables** + deny-all policies for anon/authenticated
- **Privileges revoked** for anon/authenticated (defense beyond RLS)
- **Audit logs append-only** (update/delete triggers raise; `REVOKE UPDATE, DELETE`)
- **Storage**: bucket `excel-workbooks` private, service-role managed
- **Seeded**: 151 students (A=76, B=75), 9 faculty (FAC001–FAC009; FAC001–003 dual TG), 8 subjects (BCS301–307, BAS301, Sem-3), 16 faculty-subject assignments, 2 section TGs + 5 explicit-student TG assignments, policy v1, workflow skeleton: 1,208 `subject_clearances` (DATA_PENDING) + 1,208 `eligibility_results` (DATA_PENDING) + 151 `tg_clearances` (NOT_STARTED) + 151 `hod_approvals` (PENDING)
- **No fabricated marks** — all academic values enter via real Excel uploads (DATA_PENDING everywhere)

## 4. Tests Run (actual results)

1. `db:migrate` → `✓ 001_foundation.sql applied` *(after fixing 1 index typo)*; `002_harden_grants.sql applied`
2. `db:seed` → `✓ Seed complete: 151 students, 9 faculty (TG-role users: 3), 8 subjects` *(after fixing idempotency on roles)*
3. `db:verify` → 35 tables, RLS=ON ×35, policies ×35, audit triggers ×2, indexes 87, unique-constraint proof ✅
4. `phasedReport.ts` → counts table matches seed spec exactly; dual-role users FAC001–FAC003; sections A=76/B=75
5. `checkAnon.ts` → anon READ/WRITE students REJECTED (42501), anon password-hash read REJECTED, service role ALLOWED

## 5. Unresolved / Deferred

| Item | Disposition |
|---|---|
| Auth strategy: backend-owned bcrypt users + server JWT (chosen default) vs Supabase Auth email flows | Decided in Phase 2 with user; GoFast health verified, integration possible |
| Semester label "3rd year" mapping | Data model is year-agnostic; HOD re-maps semesters via UI (no code change needed) |
| Session title naming | Cosmetic; user-facing labels configurable |

## 6. Dependencies For Next Phase (Phase 2 — Auth & RBAC)

- Everything needed is live: `users`, `user_roles`, role set {HOD, FACULTY, TG, STUDENT}
- Build: login/refresh/logout + password reset, multi-role session claims (`roles[]`), per-request DB authorization (faculty→subject, TG→section/student, HOD→department), helmet, rate limiting, audit hooks for account events
- Frontend: role-aware routing shell for Faculty/TG/Student/HOD workspaces
