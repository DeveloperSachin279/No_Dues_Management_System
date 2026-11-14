# Production Readiness Assessment

**Date:** 14 November 2026
**System:** No Dues & Academic Clearance Management System
**Database:** Supabase PostgreSQL (production connection)
**Scope:** real-data onboarding, Excel uploads, every dashboard, workflow, admin, security and build

## Verdict

The application code is **ready for a single-instance production deployment** once the institution loads
its own master data and completes the operational checklist below.

It is **not** a "seed and go" product: there is no HOD master-data upload screen, so onboarding is a
CLI operation performed by a trusted operator. Demo data has been removed and the database has been
handed off empty; every number the UI shows is derived from rows that were actually written by an
onboarding import or a real faculty/TG workbook upload.

## Evidence from this verification

| Gate | Result | Notes |
|---|---|---|
| Static typecheck (`npx tsc --noEmit`) | **Pass** | Client + server + tests |
| Regression suites (`npm test`) | **211/211 pass** | Auth, Excel, faculty, TG, HOD, student, clearance, reports, notifications, admin, concurrency, QA, security + new dictionary tests |
| Real-data E2E (`server/tests/productionE2E.ts`) | **42/42 pass** | Freshly onboarded validation fixture, real `.xlsx` uploads over HTTP |
| Production build (`npm run build`) | **Pass** | Vite client + compiled server |
| Deployment smoke (`npm run test:deploy`) | **5/5 pass** | Env validation, SPA fallback, API contract, headers, compiled entrypoint |

The E2E run covers, in order:

1. Forced password rotation for every onboarded account.
2. Honest empty-state dashboards before any academic upload.
3. Twelve real faculty workbooks (6 subjects × 2 sections): upload → preview → apply.
4. Two real TG workbooks (sections A and B).
5. Byte-identical re-upload idempotency.
6. Dashboard reconciliation against the fixture: MST, attendance, assignments, eligibility,
   TG completeness, dues and section totals.
7. HOD, faculty, TG and student detail views.
8. Manual eligibility recalculation.
9. Unknown-column mapping (gate → explicit mapping → remembered mapping reuse).
10. Stale-clearance protection after a verified row is updated by a new workbook.
11. Full faculty → TG → HOD workflow ending in `CLEARED`.
12. Notifications, approval ledger, audit log, reports and CSV export.
13. Admin import history, user directory, settings, broadcast, status toggle and password reset.
14. Cross-role authorization matrix and import-history ownership.

### Defects found during this verification

| Defect | Impact | Resolution |
|---|---|---|
| Header `Total Present` matched the greedy `/^total\b/` alias for `attendance_total` | **Every real faculty workbook would be rejected** with “duplicate field” | Alias rules split: `Total Held`/`Total Classes` → total, `Total Present`/`Present` → present, in both scopes. Pinned by `server/tests/dictionary.test.ts` (6 checks). |
| Auth rate limiter counted successful logins (`skipSuccessfulRequests: false`) | A campus behind one NAT/public IP could be locked out after 40 normal logins in 15 minutes; the E2E run itself hit 429 | Only failed attempts now count toward the 40/15-minute brute-force ceiling. Failed-login 429 test still passes. |

## Data-integrity guarantees confirmed

- Dashboard counts are SQL aggregates over real rows; no page fabricates a number.
- Students absent from a workbook are reported, never deleted; unknown enrollments are invalid, never auto-created.
- Unknown workbook columns block the import until an explicit mapping or `IGNORE` decision is recorded; decisions are reused by workbook signature.
- A data change to a previously verified/forwarded subject marks the clearance stale and blocks TG/HOD progress until re-verified.
- The HOD stage is authoritative; the student's overall status is derived on read, not stored.
- Eligibility results and TG completeness are recalculated from uploaded values; the system does not invent attendance, MST, assignments or dues.
- Audit log is append-only via database triggers; imports cannot be deleted out of history.
- Every onboarded account starts with `must_change_password = TRUE`; temporary passwords are supplied by the operator and never generated silently.
- Empty databases show honest empty states (`DATA_PENDING`, `NOT_STARTED`, missing TG data), not zero-filled fake completion.

## Known gaps and go-live conditions

### Must be accepted before go-live

| Gap | Severity | Mitigation / condition |
|---|---|---|
| Master-data onboarding is CLI-only | Medium | Run `db:onboard` from a trusted operator host. No HOD web upload exists. |
| Self-service password reset email is not implemented | Medium | Use the audited HOD admin reset flow. Do not advertise email reset. |
| No certificate/PDF issuance | Medium | Workflow ends at HOD approval/form forwarding. Certificates are out of scope. |
| No browser-level E2E (Playwright/Cypress) | Medium | API/DB/build/runtime are covered; perform a scripted manual UI acceptance pass before launch. |
| JWT stored in `localStorage` | Medium | Documented hardening item; restrict XSS surface, keep CSP/helmet headers, plan httpOnly-cookie migration. |
| Rate limits are per process | Low–Medium | Deploy one instance or add a shared limiter store before horizontal scaling. |
| No background job queue | Low | Excel apply and recalculation run inline; keep proxy timeout ≥120 s. |
| Settings UI is read-only for some keys | Low | Settings API is validated/audited; editable allow-list is exposed through the admin API. |
| No tested Docker/cloud artifact or public deployment | Low | The supported topology is one Node service + Supabase behind TLS; follow `docs/DEPLOYMENT.md`. |
| Load evidence is sequential, not concurrent throughput | Low | Phase 12 measured single-client latency at 151/310 students. Run an institution-sized pilot. |

### Required go-live sequence

1. Create a fresh Supabase project (production region), apply migrations `npm run db:migrate`, confirm `_migrations`.
2. Enable PITR/daily backups, TLS, monitoring on `/api/health`, log shipping and `TRUST_PROXY`.
3. Run `npm run db:backup`, then confirm the target is empty (`db:onboard` refuses non-empty databases).
4. Generate the template (`db:onboard:template`), fill the real department/session/semester/sections/subjects/faculty/students/TG authority, and run `--dry-run` first.
5. Import with a strong temporary password, verify the printed counts against the institution's records, then distribute credentials through a secure channel.
6. HOD and staff rotate passwords at first login; confirm `must_change_password` is enforced.
7. Faculty upload their real subject workbooks; TG upload the real dues/ERP workbooks. Spot-check rosters and totals against source spreadsheets before starting approvals.
8. Run the manual UI acceptance pass on the real data (login by each role, dashboards, one upload, one verify, one TG forward, one HOD decision, one report/CSV export).
9. Agree audit/import retention and who may run destructive maintenance (`db:reset` requires explicit confirmation and `--allow-production` under `NODE_ENV=production`).

## Final database state at handoff

The database contains **schema and `_migrations` only**. All demo rows and all validation-fixture rows were
removed with the guarded reset after the verification runs. The logical backup taken before demo removal is
kept outside the repository (`backups/` is git-ignored). The validation fixture and generated workbooks are
test artifacts and are not part of production data.

To load the institution's real data:

```bash
npm run db:onboard:template
npm run db:onboard -- --file <master.xlsx> --password "<temporary>" --dry-run
npm run db:onboard -- --file <master.xlsx> --password "<temporary>"
```

## Reproduce the verification

```bash
npx tsc --noEmit
npm test                         # 211 checks; requires demo seed and is destructive
npm run test:deploy              # build + 5 runtime checks

# real-data E2E (staging/validation only)
npm run db:reset -- --confirm=RESET-DEMO-DATA
npm run db:onboard -- --file backups/validation/master-data.xlsx --password "Onboard#2026!"
# start the server on :5055, then:
node --import tsx server/tests/productionE2E.ts
```
