# PHASE 9 REPORT — Reports, Exports & Audit Trail

Date: 2026-11-10 · Status: COMPLETE · Tests: **16/16 new** · Full regression: **132/132**
(auth 24, Excel 22, faculty 11, TG 15, HOD 14, student 9, clearance 21, reports 16)

## 1. What Was Implemented

### Backend — reporting read model
`server/services/reporting.ts` is a read-only module that builds every report from the authoritative workflow
tables. It never writes workflow state and never fabricates a stage.

- **One row per active student** in the active session, joined to section, semester, TG record, TG clearance,
  HOD approval, subject-clearance aggregates and eligibility aggregates.
- **Honest defaults:** a missing `hod_approvals` row surfaces as `PENDING`; a missing `tg_clearances` row as
  `NOT_STARTED`; a missing TG record as `MISSING` data; subject rows that do not exist count as `NOT_STARTED`
  in the subject report rather than silently shrinking the denominator.
- **Derived student status** precedence: HOD `APPROVED`/`FORM_FORWARDED`/`CERTIFICATE_ISSUED` → `CLEARED`;
  HOD `REJECTED` → `REJECTED`; HOD `RETURNED_FOR_CORRECTION` → `RETURNED_FOR_CORRECTION`; HOD or TG `BLOCKED`
  → `BLOCKED`; any real TG record, TG progress or subject progress → `IN_PROGRESS`; otherwise `NOT_STARTED`.
  Derived status is computed on read and is **never persisted**.
- **Exact completeness semantics:** TG data is `COMPLETE` only when fees status, ERP attendance totals/present
  and all four dues heads are non-null; effective attendance % is recomputed from present/total when available.
- **Section aggregates** are grouped from the exact same student rows used by the student report, so section
  totals, department totals and CSV rows always agree.
- **Subject × section aggregates** use active-student denominators, expose `not_started` explicitly, and join
  the assigned faculty names from `faculty_subject_assignments`.

### Backend — `/api/reports` (HOD-only, read-only)
| Endpoint | Behavior |
|---|---|
| `GET /api/reports/overview` | Session, generated timestamp, full student summary, section aggregates, and stage distributions for subject / TG / HOD / derived status. All stage keys are present with real zero values. |
| `GET /api/reports/sections` | Per-section aggregates: students, cleared, rejected, returned, blocked, HOD pending, in progress, not started, outstanding students, total dues, fees cleared, subject rows/cleared, stale rows, clearance rate and subject-clearance rate. |
| `GET /api/reports/subjects` | Every subject × section pair with students, rows, not started, pending, cleared, verified, forwarded, returned, blocked, stale, eligible/not eligible/eligibility pending, faculty names, `completion_pct` and `eligibility_pct`. |
| `GET /api/reports/students` | Filterable paginated student report: `q`, `sectionId`, `hodStage`, `tgStage`, `data` (COMPLETE/PARTIAL/MISSING), `dues` (OUTSTANDING / CLEARED), `stale`, `page`, `limit` (1–100). Returns the filtered summary plus pagination. |
| `GET /api/reports/export/students.csv` | CSV of **all rows matching the same filters** (not just the visible page), UTF-8 BOM, CRLF line endings, RFC-4180 escaping, session/date-stamped filename and `Content-Disposition: attachment`. |

Validation: malformed `sectionId` → `400 INVALID_FILTER`; `page < 1`, `limit` outside 1–100 or non-numeric →
`400 INVALID_PAGINATION`. Anonymous → 401; FACULTY/TG/STUDENT → 403.

### Backend — `/api/audit` (HOD-only, read-only)
| Endpoint | Behavior |
|---|---|
| `GET /api/audit/logs` | Paginated audit trail joined to actor name/username. Filters: `q` (action, entity type/id, reason, actor name/username), exact `action`, `entityType`, `actorRole`, `from`/`to` (`YYYY-MM-DD`, inclusive end-of-day), `page`, `limit`. Returns global facets for filter selects. |
| `GET /api/audit/logs/:id` | Full audit entry including stored `old_value` / `new_value`, entity id, import ref, IP and actor. Invalid UUID → 400; unknown → 404. |
| `GET /api/audit/approval-actions` | Paginated workflow ledger joined to student and actor. Filters: `q`, `studentId`, exact `action`, `recordType` (SUBJECT/TG/HOD), `actorRole`, date range, pagination. Returns entry/exit stage, reason and facets. |

Invalid dates → `400 INVALID_DATE`; reversed range → `400 INVALID_DATE_RANGE`; unknown action/record type/role →
400. The tables stay append-only: database triggers still block UPDATE/DELETE on `audit_logs`.

Supporting change: `server/index.ts` mounts `/api/reports` and `/api/audit`; the remaining 501 namespaces are now
only `notifications` and `admin`.

### Frontend
- `src/api/client.ts` — `api.download(path, fallbackFilename)` performs an authenticated binary fetch with the
  bearer token, rejects with `ApiError` on non-2xx (so an error payload is never saved as a CSV), reads the
  server filename from `Content-Disposition`, and triggers a blob download.
- `src/pages/hod/HodReportsPage.tsx` — HOD Reports & Exports workspace with four tabs:
  - **Department summary:** real totals (students, cleared with rate, in progress, not started, outstanding dues,
    HOD pending, rejected, returned, blocked, stale, fees cleared/pending/unknown, TG complete/partial/missing),
    clearance-rate bars, subject/eligibility breakdowns, and four stage-distribution panels.
  - **Sections:** per-section cards plus the full section aggregate table.
  - **Subjects × sections:** client-side search (code/name/faculty) and section filter over the real 16
    subject×section rows, including completion and eligibility columns.
  - **Student report & CSV:** server-side filters (search debounce, section, HOD stage, TG stage, data quality,
    dues, stale), page size 25/50/100, exact filtered summary, pagination, and a CSV export of all filtered rows.
  - Every number comes from `/api/reports/*`; statuses are rendered from returned stages only.
- `src/pages/hod/HodAuditPage.tsx` — two tabs:
  - **Audit trail:** filters (search, from/to dates, action, role, entity type), facet-driven selects, paging,
    expandable rows that fetch `/api/audit/logs/:id` and render the stored old/new JSON, actor, entity, import
    ref and IP.
  - **Approval ledger:** filters (search, dates, action, role, record type), paging, student + actor joins,
    exact entry → exit stage transitions and reasons.
- `src/App.tsx` — routes `/hod/reports` and `/hod/audit`.
- `src/components/layout/AppShell.tsx` — HOD navigation now includes **Reports & Exports** and **Audit Trail**
  between Students and Excel Sync.

## 2. Database Changes
Migration **`server/db/migrations/006_reporting_indexes.sql`** applied successfully (`npm run db:migrate`).
It adds eight additive indexes only; no table or data changes:

| Index | Purpose |
|---|---|
| `idx_students_session_status` | active-student report scans |
| `idx_approval_actions_created` | ledger time-ordering |
| `idx_approval_actions_student_created` | per-student timeline |
| `idx_approval_actions_type_created` | record-type filtering |
| `idx_audit_action_created` | audit action filtering |
| `idx_audit_actor_created` | audit actor filtering |
| `idx_subject_clearances_stage` | subject stage distribution |
| `idx_hod_approvals_stage` | HOD stage distribution |

`audit_logs` remains append-only; the DB triggers `trg_audit_block_update` / `trg_audit_block_delete` are
unchanged and no delete path exists in the reporting/audit modules.

## 3. Tests Run (actual results)
Commands and results:
- `npm run test:reports` → **16/16 passed**
- `npm test` → **132/132 passed** (auth 24, Excel 22, faculty 11, TG 15, HOD 14, student 9, clearance 21,
  reports 16)
- `npx tsc --noEmit` → clean
- `npm run build` → Vite production build succeeded

Fixture: the reports suite resets the active session's whole workflow skeleton (151 active students, 8 subjects,
2 sections) and then seeds five deterministic section-A states:
- S1 `23AID001`: complete TG data, fees cleared, zero dues, TG `FORWARDED`, HOD `APPROVED`, 8 subjects
  `FORWARDED` (7 eligible / 1 not eligible) → `CLEARED`.
- S2 `23AID002`: complete TG data, fees pending ₹750, TG `VERIFIED`, HOD `PENDING`, 8 subjects `VERIFIED`
  (8 eligible) → `IN_PROGRESS`.
- S3 `23AID003`: partial TG data (₹100), TG `NOT_STARTED`, HOD `RETURNED_FOR_CORRECTION`; 4 verified,
  2 returned (one stale), 1 blocked, 1 data pending.
- S4 `23AID004`: no TG record, HOD `REJECTED` → `REJECTED`.
- S5 `23AID005`: complete TG data, fees cleared, zero dues, TG `BLOCKED`, 8 verified (1 stale) → `BLOCKED`.
- Remaining 146 students: `DATA_PENDING` subject rows, `NOT_STARTED` TG, `PENDING` HOD → `NOT_STARTED`.

The fixture also inserts five deterministic `approval_actions` rows and three synthetic append-only
`audit_logs` rows tagged with a run id.

Coverage:
1. Fixture sanity: real HOD/faculty/TG/student logins, 151 students, 2 sections, 8 subjects.
2. Security: all seven report/audit endpoints reject FACULTY, TG, STUDENT (403) and anonymous (401).
3. Overview: every summary count, fee/dues/TG-data/subject/eligibility total and both rates match independently
   calculated expected values (e.g. 151 total, 1 cleared, 1 rejected, 1 returned, 1 blocked, 1 in progress,
   146 not started, ₹850 outstanding, 1208 subject rows, 28 cleared, 0.66% / 2.32% rates).
4. Overview: subject/TG/HOD/derived stage distributions are exact, including zero-valued stages.
5. Sections: section A (76 students) and B (75) aggregates and rates match the fixture exactly.
6. Subjects: 16 subject×section rows; BCS301-A counts/rate and BCS304-A returned/stale/not-eligible are exact;
   BCS301-B shows 75 students pending; assigned faculty name is present.
7. Students: 151 rows in 7 pages of 25, first row `23AID001`, filtered summary matches.
8. Students: search, HOD stage, data quality, dues, stale, section and page filters return exact counts.
9. CSV export: authenticated response, attachment filename, raw bytes start with `EF BB BF` (UTF-8 BOM),
   header + exactly one filtered row, derived/HOD status present, outstanding filter returns two rows.
10. Reports validation: bad section id and all invalid pagination combinations return the documented 400 codes.
11. Audit logs: run-id filter returns exactly three entries with actor names, change flags and correct facets.
12. Audit logs: action, entity, role and date range filters and 2-row pagination operate on real rows; future
    date range returns zero.
13. Audit detail: full old/new JSON values, action and entity id are returned by id.
14. Audit validation: malformed dates, reversed ranges, malformed ids and unknown ids are handled honestly.
15. Approval ledger: run-id filter returns five actions; role/action/record-type/student filters and paging are
    exact; facets and joined actor/student names are present.
16. Ledger validation: invalid action, record type, role, student id, pagination and date are rejected with the
    documented codes.

Development note: the CSV test originally asserted the BOM on `Response.text()`, but the Fetch standard decodes
UTF-8 and drops a leading BOM. The product response was already correct; the test now fetches `arrayBuffer()`
and asserts the raw `EF BB BF` bytes before decoding. No product bug was found.

## 4. Known Limitations (documented, not hidden)
| Item | Note |
|---|---|
| In-process aggregation | Reports load all active student rows and aggregate in Node (151 students today). This is simple, exact and fast at department scale; a future 10k+ scale would move filters into SQL or a materialized view. |
| CSV only | Student CSV export exists; PDF/XLSX and subject/section CSV exports are future work. |
| No scheduled exports | Downloads are on demand; no email delivery or scheduling. |
| Audit retention | `audit_logs` is append-only and has no retention/archival job; rows accumulate by design. |
| No browser E2E | UI compiles, typechecks and calls the real APIs; automated browser tests are Phase 12 scope. |
| Test data residue | The reports suite intentionally resets the active session's workflow skeleton and leaves its deterministic fixture states. Run it only against the test database / when a reset is acceptable. |
| No report drill-down | Student rows are report-only; the existing `/hod/students` directory provides the 360° drawer. |
| Derived status not persisted | Deliberate: the HOD stage remains authoritative and reports recompute on read. |

## 5. Next Phase Dependency
Phase 10 (notifications) can build directly on:
- `audit_logs` and `approval_actions` as the real event stream: actor, role, action, entity type/id, entry/exit
  stage and reason are already recorded for every workflow transition;
- the existing `notifications` table (`user_id`, `title`, `message`, `kind`, `entity_ref`, `is_read`, `created_at`)
  — no schema invention needed for a first notification inbox;
- the exact stage vocabulary and derived-status precedence documented here, so notification copy never invents a
  state;
- `/api/reports/*` summary queries for HOD digest counts;
- the Phase 9 indexes on `audit_logs` / `approval_actions` timestamps for polling or incremental reads.

`/api/notifications` remains the next 501 stub to replace; `/api/admin` remains reserved for the hardening phase.
