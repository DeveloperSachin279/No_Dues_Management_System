# PHASE 4 REPORT — Faculty Workspace

Date: 2026-11-07 · Status: COMPLETE · Tests: **11/11 new** · Full regression: **57/57** (auth 24, Excel 22, faculty 11)

## 1. What Was Implemented

### Backend — `server/routes/faculty.routes.ts`
| Endpoint | Behavior |
|---|---|
| `GET /api/faculty/overview` | Real aggregates per assignment: students, evaluated, eligible / not eligible / data pending / not evaluated, stale + verified counts, policy thresholds. Faculty sees only own assignments; HOD sees all active-session assignments. |
| `GET /api/faculty/subjects/:subjectId/students?sectionId=&status=` | Section roster (75-student sections): MST marks, assignment rows/completion, attendance totals + effective %, eligibility snapshot, deficiencies, extra-work flag. Optional status filter. |
| `POST /api/faculty/subjects/:subjectId/recalculate` | Runs the real eligibility engine per active student in chunks of 8; upserts `eligibility_results`; writes `ELIGIBILITY_RECALCULATED` audit event with actor + result counts. |
| `GET /api/faculty/students/:studentId?subjectId=` | Per-student detail: raw MST rows, assignment rows, attendance record, eligibility snapshot/deficiencies. |
| `GET /api/faculty/my-assignments` | Existing Phase-3 assignment lookup retained (now shares ownership rules). |

Authorization: every subject/section/student read is DB-checked against `faculty_subject_assignments`; HOD override only where specified; students/unauthenticated users rejected (403/401). No wire-supplied identity.

### Frontend
- `src/pages/faculty/FacultyOverview.tsx` — real subject cards with eligibility distribution bars, totals, policy thresholds, stale-clearing warning, links to roster and Excel Sync.
- `src/pages/faculty/FacultySubjectPage.tsx` — searchable/filterable roster table (attendance, MST best, assignments, eligibility, gap reason), recalculation action with live result notice, and a per-student detail drawer fed by the detail endpoint.
- Routes: `/faculty` now renders the real workspace; `/faculty/subjects/:subjectId/:sectionId` renders the roster.
- No fabricated metrics: “Not evaluated” is shown honestly when no eligibility snapshot exists.

## 2. Database Changes
- No new migration. Reads/writes existing Phase-1 tables: `faculty_subject_assignments`, `students`, `mst_records`, `assignment_records`, `student_subject_records`, `eligibility_results`, `eligibility_policy_versions`, `subject_clearances`, `audit_logs`.
- Recalculation upserts `eligibility_results` snapshots (policy version pinned) and appends audit rows via the single audit service.

## 3. Tests Run (actual results)
Command: `npm run test:faculty` → **11/11 passed** (full `npm test` → 57/57).

Coverage:
1. Fixtures/logins resolved from live DB (FAC001, FAC004, HOD, student).
2. Faculty overview scoped to own assignments; counts match DB; totals consistent.
3. HOD overview returns all 16 department assignments.
4. Roster returns all 75 section students; all `NOT_EVALUATED` before first calculation.
5. Recalculation produces exactly 1 `ELIGIBLE`, 1 `NOT_ELIGIBLE`, 1 `DATA_PENDING` from deterministic fixtures.
6. Roster reflects attendance 80%, MST 20, 8/8 assignments, 3 deficiencies, extra-work flag.
7. Status filter returns only matching students.
8. Student detail returns raw MST/assignment rows, effective attendance, eligibility snapshot.
9. Unassigned faculty rejected on roster, detail and recalculation (403).
10. Student token rejected (403); anonymous rejected (401).
11. Manual recalculation audit row matches the real actor and payload.

Honest notes: the first test run failed 8/11 due to a test-side context-shape bug (`subject_id` vs `subjectId`) and one wrong expected count (data not yet evaluated). Both were fixed; no product assertion was weakened.

## 4. Known Limitations (documented, not hidden)
| Item | Note |
|---|---|
| Recalculation cost | ~3 queries/student, chunked concurrency 8; a 75-student section takes a few seconds. No background job queue yet (Phase 11). |
| Roster pagination | Section roster returns all active students (75 now; designed for 310 scale later). Server-side pagination is a Phase 11 optimization. |
| Eligibility freshness | Roster shows the latest snapshot; after direct DB edits it can lag until recalculation (button/import). UI labels the recalculated timestamp. |
| Manual marks entry | Intentionally absent: Excel upload is the primary Faculty/TG data-entry workflow (master requirement). |
| HOD actions | HOD has read access here; approval workflows ship in Phase 8. |
| Browser E2E | Pages compile and use real APIs; automated browser tests arrive with Phase 12 QA. |

## 5. Next Phase Dependency
Phase 5 (TG panel) can reuse: ownership-check pattern, roster aggregation shape, effective-attendance helper, chunked recalculation + audit pattern, and the eligibility badge UI. Phase 6 (HOD) reuses the overview aggregate query with department-wide scope. Phase 8 clearance actions will read `subject_clearances` (already surfaced as stale/verified counts here).
