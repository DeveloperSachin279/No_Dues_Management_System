# PHASE 12 REPORT — QA, Role-Abuse Security & 310-Student Load

Date: 2026-11-11 · Status: COMPLETE
Tests: **21/21 Excel QA + 15/15 security + 205/205 full regression**
Load: **151 → 310 students, 160/150-row real Excel imports, clean restore to 151**

## 1. What Was Implemented

### Excel scenario QA (`server/tests/excelScenarios.test.ts`) — 21 checks
A deterministic suite over the real Excel engine (no database, no mocks of the parser). It exercises the
workflows that previously only had happy-path coverage:

| # | Scenario |
|---|---|
| 01 | Header normalization/matching across case and punctuation |
| 02 | Every enrollment dialect (`Roll No`, `USN`, `Reg No`, …) reaches `enrollment_number` |
| 03 | Assignments expand `A1..A20`; out-of-range columns stay unmapped |
| 04 | `Totally Unknown KPI` is not mistaken for total attendance |
| 05 | Numeric coercion accepts numbers, commas and `%`; rejects text |
| 06 | Fees/dues booleans accept paid/yes/cleared/pending/no |
| 07 | Decorative title rows are skipped to find the real header |
| 08 | Blank/decorative rows are counted but never become students |
| 09 | Duplicate enrollment rows keep the first and flag later rows |
| 10 | An unmapped column forces the confirmation mapping step |
| 11 | A workbook without an enrollment column is flagged, never guessed |
| 12 | The best sheet is the one with enrollment + the most data rows |
| 13 | No enrollment sheet → first readable sheet is the fallback |
| 14 | TG scope maps ERP attendance, fees, all four dues heads and remarks |
| 15 | TG scope never maps faculty-only subject columns |
| 16 | Harvest uses the confirmed mapping and drops enrollment/IGNORE |
| 17 | A manually mapped unknown column is harvested under its chosen field |
| 18 | Enrollment values are trimmed and uppercased for stable matching |
| 19 | File hashing is deterministic SHA-256 and changes with content |
| 20 | Empty sheets are ignored when choosing the best sheet |
| 21 | A corrupt workbook buffer fails with a controlled `UNSUPPORTED_FILE` |

**Production fix found by QA 20:** `server/services/excelEngine/inspector.ts` now rejects a sheet whose cells are
all empty. Previously an empty tab could become the “best sheet” or a phantom mapping target. A workbook with no
usable sheet is still rejected by the upload route.

### Role-abuse / authorization QA (`server/tests/security.test.ts`) — 15 checks
Real HTTP server + real Postgres; every request passes through `requireAuth` and the route’s own guards.

| # | Check |
|---|---|
| 01 | Fixtures: role sets, sections, BCS301 owners (FAC001-A / FAC002-B), FAC007 explicit 001–005 |
| 02 | Anonymous reads → 401 on every protected surface; `/api/health` stays public |
| 03 | Malformed, wrong-secret, expired and unknown-subject tokens → 401 |
| 04 | Role claims in a correctly signed token are ignored (student→HOD forgery → 403, real roles returned) |
| 05 | Read matrix across HOD / FACULTY / TG / STUDENT matches route guards (14 paths × 4 roles) |
| 06 | Read scope: HOD spans both sections; faculty subject×section and TG section/explicit scope confined |
| 07 | Subject writes reject anonymous/HOD/student/non-owning faculty; no clearance row created |
| 08 | TG writes reject anonymous/HOD/non-TG/student/out-of-scope TGs (incl. 23AID006 vs FAC007); no row created |
| 09 | HOD writes reject other roles; valid HOD reaches business validation (`INVALID_ACTION`, unknown student 404) |
| 10 | Every mutating admin route is HOD-only; denied calls leave status, hash, rotation flag, settings, notifications unchanged |
| 11 | Excel upload roles enforced before file handling; allowed roles without a file get 400; no import rows created |
| 12 | Import detail/mapping/history enforce upload ownership; HOD can read all; other faculty history excludes the import |
| 13 | Notification IDOR impossible (foreign read 404, `is_read` unchanged, owner read 200, inbox scoped) |
| 14 | Post-abuse integrity: workflow/audit/notification/account counts identical to the post-login baseline |
| 15 | 401/403 responses are JSON, carry `X-Request-Id`, are `no-store`, and leak no internals |

**Real findings handled in the suite, not papered over:**
- Every TG account also holds `FACULTY` (additive roles), so TG access to `/api/faculty/overview` is legitimately
  200, not 403. The matrix models deployment reality.
- The first TG out-of-scope probe targeted 23AID001, which FAC007 may access. It now targets 23AID006, the
  documented out-of-scope student.
- Login writes a `LOGIN` audit row, so the integrity baseline is captured **after** the fixture logins.

The suite cleans up its synthetic import and notification. Denied actions create no audit rows because they are
rejected before service logic.

### 310-student load test (`server/tests/load.ts`)
One process, one machine, same endpoints, like-for-like measurement at both dataset sizes:

1. Assert the seeded 151-student baseline (76 A / 75 B).
2. Measure nine HOD/reports/admin/faculty endpoints at 151 (10 samples + 2 warm-ups each).
3. Insert 159 synthetic students (`23LOAD001`–`23LOAD159`, `loadqa001`–`loadqa159`) → 310 (160 A / 150 B).
4. Upload and apply a **160-row BCS301-A workbook as FAC001** and a **150-row BCS301-B workbook as FAC002**
   through the real `/api/excel/faculty/upload` + `/api/excel/imports/:id/apply` routes.
5. Seed realistic workflow state for the synthetic students: 1 TG record, 1 TG clearance, 1 HOD approval and
   8 subject clearances each.
6. Re-measure the same endpoints at 310.
7. Delete synthetic workflow rows, students and accounts; verify 151 active students remain.

Artifact: `docs/PHASE12_LOAD_RESULTS.json`.

## 2. Database Changes

**No schema or migration changes in Phase 12.** The load run changed data only:

| Table | Before | At 310 | After cleanup |
|---|---:|---:|---:|
| Active students | 151 | 310 | **151** |
| `subject_clearances` | 1,193 | 2,465 | 1,193 |
| `tg_clearances` | 151 | 310 | 151 |
| `hod_approvals` | 151 | 310 | 151 |
| `eligibility_results` | 1,176 | 1,339 | 1,176 |
| `mst_records` | 102 | 638 | 102 |
| `assignment_records` | 22 | 630 | 22 |
| `excel_imports` | 207 | 209 | **209 at load cleanup** (see residue) |

Post-run counts were re-read from the database after the complete regression: active students 151,
`subject_clearances` 1,193, `tg_clearances` 151, `hod_approvals` 151, `eligibility_results` 1,176,
`mst_records` 102 and `assignment_records` 22 — identical to the pre-run baseline.

**Recorded residue (not hidden):** the two load imports remain in `excel_imports`
(`fcd43944-a7dd-477c-9850-d9f6c81beba1`, `1377d6af-b5d8-437c-b45a-ffbd128b472b`). `audit_logs.import_ref`
references them and the audit ledger is append-only via DB trigger, so deleting them would either violate the FK
or require mutating audit history. Their change rows reference synthetic students and were removed; the import
summary rows are ordinary, auditable history. The QA/security/regression suites that ran afterwards recorded their
own audited imports as well, so the live table now holds 226 rows — all real upload history, none fabricated.

## 3. Tests Run (actual results)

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
| **Excel QA (new)** | **21/21** |
| **security (new)** | **15/15** |
| **Total** | **205/205** |

`npm test` now runs QA and security after the destructive concurrency suite; both are self-cleaning. The load test
is deliberately **not** in `npm test` (it inserts 159 students and takes ~1 minute): `npm run test:load`.

### Excel imports under load — both real, both COMPLETED
| Workbook | Rows | Upload | Apply | Changed | Unchanged | Invalid | Conflict | Missing |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| BCS301-A (FAC001) | 160 | 2,214 ms | 7,195 ms | 959 | 1 | 0 | 0 | 0 |
| BCS301-B (FAC002) | 150 | 912 ms | 7,682 ms | 900 | 0 | 0 | 0 | 0 |

Expected changed cells = rows × 6 faculty fields: 160×6=960 and 150×6=900. A reports 959 changed + 1 unchanged
because 23AID001’s MST2 already equalled the generated value (18/18); the workbook totals and import completion
are correct. This is idempotent behavior, not a lost write.

### Latency at 151 vs 310 (sequential, single client, remote Supabase)
| Endpoint | p50 151 | p95 151 | p50 310 | p95 310 | p95 ratio | Response at 310 |
|---|---:|---:|---:|---:|---:|---:|
| `hod_overview` | 202.46 | 209.08 | 202.96 | 205.37 | 0.98× | 10,778 B |
| `hod_students` | 184.71 | 232.36 | 172.60 | 300.65 | 1.29× | 209,421 B |
| `hod_students?limit=100` | 174.57 | 461.33 | 205.53 | 408.71 | 0.89× | 209,421 B |
| `reports_overview` | 206.35 | 280.34 | 206.58 | 307.27 | 1.10× | 1,946 B |
| `reports_students?limit=50` | 202.29 | 211.99 | 203.81 | 215.53 | 1.02× | 37,737 B |
| `reports_sections` | 135.42 | 178.32 | 206.51 | 319.25 | 1.79× | 815 B |
| `reports_subjects` | 170.26 | 417.72 | 102.27 | 205.07 | 0.49× | 7,288 B |
| `admin_overview` | 205.68 | 276.06 | 203.94 | 233.79 | 0.85× | 2,438 B |
| `faculty_overview` | 102.35 | 105.29 | 103.41 | 216.51 | 2.06× | 9,442 B |

All 18 measurements returned 200 on every sample. Doubling the dataset roughly doubled `hod_students` payload
(99,922 → 209,421 B) while p95 rose 1.29×. The two worst ratios are sub-320 ms absolute endpoints; no endpoint
approached the 2,000 ms budget. Phase 11 p95 comparisons (where the endpoint existed) are included in the JSON:
`reports_overview` is 70.1% faster, `admin_overview` 51.8% faster, `reports_students` 21.8% faster, `hod_overview`
flat (−0.4%), `hod_students` 45.8% slower at 310 (the only regression, from the larger table scan + payload).

### Cleanup — verified
- Removed **159 synthetic students / 159 synthetic users**.
- Removed all synthetic workflow, eligibility, MST, assignment and import-change rows.
- **151 active students remain**; `dataset.active_students` after cleanup equals the pre-run baseline.
- No cleanup errors.

### Static/build gates
- `npx tsc --noEmit` → clean.
- `npm run build` → success in 20.28 s; entry 300.76 kB / 93.93 kB gzip; no chunk-size warning.
- Removed the scratch `server/tests/_fixtureProbe.ts`.

## 4. Known Limitations (documented, not hidden)
| Item | Note |
|---|---|
| No browser E2E | Suites are HTTP/API/DB and parser-level. No Playwright/Cypress browser automation was added. |
| Sequential load only | 310-student figures are single-client latency from this machine against the current Supabase region. No concurrency, throughput or sustained-load claim. |
| Fixed baseline assumption | The load harness aborts if the database is not at exactly 151 active students; it fails safe rather than measuring a polluted baseline. |
| Audited import residue | The two load imports cannot be deleted without mutating the append-only audit ledger; they remain as real history. |
| Remote-DB variance | p95 values move with Supabase round-trip variance; warm-ups and same-process A/B comparison reduce, but do not eliminate, noise. |
| One unchanged cell | BCS301-A reports 1 unchanged cell because 23AID001’s MST2 was already 18; this is correct idempotent behavior, not a lost write. |
| Rate limits per process | `express-rate-limit` state is in-memory; multi-instance deployments need a shared store. |
| In-app notifications only | No email/SMS/push delivery. |
| No job queue | Excel apply and eligibility recalculation run inline in the request. |
| Settings editing not in UI | The validated settings API exists; the Admin Overview displays settings read-only. |
| DEV-only reset token | Password reset in development still exposes the token in the response/UI as documented earlier. |
| Token in localStorage | Browser auth persists the JWT in `localStorage`; no httpOnly-cookie migration. |

## 5. Next Phase Dependency
Phase 13 (deployment/operations) can build on:
- the **205-check regression gate** (`npm test`) and separate `npm run test:qa`, `npm run test:security`,
  `npm run test:load`, `npm run test:perf` targets;
- a clean typecheck and production build;
- the verified 310-student behavior and `docs/PHASE12_LOAD_RESULTS.json` as the capacity baseline;
- the documented residue and cleanup procedure as the template for any environment refresh;
- existing migration order 001–008 and the seed script as the deployment bootstrap.
