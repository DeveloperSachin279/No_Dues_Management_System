# PHASE 7 REPORT — Student Portal (Self-Scoped Clearance View)

Date: 2026-11-10 · Status: COMPLETE · Tests: **9/9 new** · Full regression: **95/95**
(auth 24, Excel 22, faculty 11, TG 15, HOD 14, student 9)

## 1. What Was Implemented

### Backend — `server/routes/student.routes.ts` (mounted at `/api/student`)
| Endpoint | Behavior |
|---|---|
| `GET /api/student/overview` | The authenticated student's own 360° clearance view, resolved **only** from `req.user.studentId` (no student-id parameter exists, so there is no IDOR surface): identity/section/semester/session/department; TG-owned record (fees, ERP attendance totals + effective %, four dues heads, remarks, completeness); TG clearance (default `NOT_STARTED`); HOD approval (default `PENDING`); every subject clearance joined to its eligibility snapshot and assigned faculty name(s); the append-only approval action ledger (latest 20, with actor names); and a computed summary. |

Summary content:
- subject stage counts: total, cleared (`VERIFIED`/`FORWARDED`), verified, forwarded, returned, blocked, data pending, not started, pending verification, stale;
- eligibility counts: eligible, not eligible, eligibility pending, not evaluated;
- TG data status (`COMPLETE`/`PARTIAL`/`MISSING`), TG stage, HOD stage, fees status, total dues, effective ERP attendance;
- `overall_status` — derived read model: HOD approved/form-forwarded/certificate-issued → `CLEARED`; HOD rejected/blocked/returned map to their own states; otherwise `IN_PROGRESS` when any subject or TG workflow progress exists, else `PENDING`;
- `next_action` — derived guidance with explicit precedence: HOD decisions first, then missing/partial TG data, pending fees, outstanding dues, stale clearances, blocked subject clearances, pending TG verification, subject verification backlog, then awaiting HOD approval.

Honesty rules:
- No fabricated values: absent TG record → `tg_record: null`, `MISSING`, ₹0 dues; absent TG clearance → `NOT_STARTED`; absent HOD approval → `PENDING`.
- `overall_status` / `next_action` are labelled as derived in the UI and are never persisted or written back.
- Dues sum only the four TG-owned heads; fees status is reported separately.
- Certificate/form download is not shown because it is not implemented yet (certificate phase).

Authorization: `requireAuth` + `requireRole('STUDENT')`. Faculty, TG and HOD tokens receive 403; anonymous requests 401. The `student` namespace is removed from the 501 stub list.

### Frontend
- `src/pages/student/StudentDashboard.tsx` (`/student`, replacing the placeholder `RoleOverview`):
  - status banner with the derived progression state and next action, explicitly labelled as derived from live records;
  - six real tiles: subjects cleared, TG data status/stage, fees, total dues, effective ERP attendance, eligibility;
  - TG-owned record card with all four dues heads, total, remarks and completeness; honest empty state when no TG row exists;
  - clearance-stage card: TG clearance, subject clearance counts (verified/forwarded/pending/returned/blocked/stale), HOD approval with decision timestamp and remarks;
  - "What is pending" panel built only from non-zero real counts;
  - subject table: code/name, assigned faculty, clearance stage (with stale marker), eligibility status, attendance %, MST marks, assignments completed/required;
  - workflow history from the real `approval_actions` ledger.
- `src/App.tsx` — `/student` now renders `StudentDashboard`; unused `RoleOverview` import removed (the legacy component remains on disk for reference).
- `src/components/layout/AppShell.tsx` — student nav label is now `My Clearance`.
- Every number comes from `/api/student/overview`; no client-side fabrication.

## 2. Database Changes
- **None.** Phase 7 is a read-only projection over existing tables: `students`, `sections`, `semesters`, `academic_sessions`, `departments`, `subjects`, `subject_clearances`, `eligibility_results`, `tg_student_records`, `tg_clearances`, `hod_approvals`, `approval_actions`, `faculty_subject_assignments`, `faculty_profiles`, `users`.
- No migration required.

## 3. Tests Run (actual results)
Command: `npm run test:student` → **9/9 passed**. Full `npm test` → **95/95 passed**.

Fixture: `23AID001` (section A) seeded with 8 subject rows — 2 `VERIFIED`, 1 `FORWARDED`, 3 `DATA_PENDING`, 1 `RETURNED_FOR_CORRECTION` + stale, 1 `BLOCKED`; eligibility snapshots 3 eligible / 1 not eligible / 4 pending; a complete TG record with fees pending and ₹250 library dues; TG clearance `PENDING_VERIFICATION`; HOD approval `PENDING`; one TG `VERIFY` action.

Coverage:
1. Real login and active student resolution from the DB (section A).
2. Self identity + exact summary: subjects 8, cleared 3, verified 2, forwarded 1, returned 1, blocked 1, data pending 3, stale 1; eligible 3, not eligible 1, eligibility pending 4; TG `COMPLETE`, fees pending, ₹250 dues, 80% ERP, HOD `PENDING`, overall `IN_PROGRESS`, next action "fees are pending".
3. Subject detail: stages, eligibility, 88.5% attendance, MST 24, 4/4 assignments, assigned faculty name, stale reason, blocked stage, not-eligible snapshot.
4. TG record fields, clearance stage, HOD stage and the real `VERIFY` action ledger entry with actor name.
5. Security: Faculty, TG and HOD tokens → 403; anonymous → 401.
6. No IDOR: `?studentId=`/`student_id=`/`id=` tampering with another student's UUID does not change the returned student.
7. Honest defaults: deleting TG-owned rows yields `tg_record: null`, `NOT_STARTED`, `MISSING`, ₹0 and a "no TG record" next action.
8. Honest defaults: deleting the HOD approval row yields `PENDING`.
9. Derived status: an `APPROVED` HOD stage resolves to `CLEARED` with "no action required".

No product bugs were found in this phase; the new suite passed after the fixture was built. (The build and full regression were rerun after wiring the UI.)

## 4. Known Limitations (documented, not hidden)
| Item | Note |
|---|---|
| Read-only | Students cannot submit forms or corrections yet; write actions and the Faculty→TG→HOD workflow ship in Phase 8. |
| Derived progression | `overall_status` and `next_action` are computed hints from stage data, not a stored workflow decision; the HOD stage remains the authoritative decision. |
| Certificate | No PDF/form download is offered — certificate issuance is a later phase. |
| Notifications | No email/in-app alerts; students see updates on refresh. |
| Real-time | Dashboard refreshes on demand only. |
| History scope | Subject/clearance data is scoped to the student's active session; cross-session transcript/history arrives with reports. |
| Browser E2E | Pages compile and call real APIs; automated browser tests arrive with Phase 12 QA. |

## 5. Next Phase Dependency
Phase 8 (clearance workflow) can build on: the stage vocabulary and default semantics verified here (`DATA_PENDING` → `PENDING_VERIFICATION` → `VERIFIED` → `FORWARDED`; TG `NOT_STARTED` → `PENDING_VERIFICATION` → `VERIFIED` → `FORWARDED`; HOD `PENDING` → `APPROVED`/`REJECTED`/`RETURNED_FOR_CORRECTION`), the append-only `approval_actions` ledger format, the stale-clearance handling, and the student summary/next-action derivation. Phase 8 must write these transitions with authorization (faculty owns subject×section, TG authorized per assignment, HOD department-wide) and audit every action.
