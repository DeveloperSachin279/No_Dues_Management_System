# PHASE 5 REPORT — TG (Teacher Guardian) Workspace

Date: 2026-11-07 · Status: COMPLETE · Tests: **15/15 new** · Full regression: **72/72** (auth 24, Excel 22, faculty 11, TG 15)

## 1. What Was Implemented

### Backend — `server/routes/tg.routes.ts`
| Endpoint | Behavior |
|---|---|
| `GET /api/tg/overview` | Real aggregates over the TG's assigned students: total, TG data complete / partial / missing, fees cleared, students with outstanding dues, total dues, average ERP attendance, remarks count, section coverage, TG + faculty clearance stage distributions. HOD sees the whole active session (151 students, both sections). |
| `GET /api/tg/students?q=&data=&dues=` | Full TG roster with enrollment, name, section, ERP attendance totals/percentage, fees status, four dues columns, computed total dues, honest data status (`COMPLETE` / `PARTIAL` / `MISSING`), TG clearance stage and staleness. Server-side search + completeness/dues filters. HOD sees all 151 students. |
| `GET /api/tg/students/:studentId` | Per-student TG record, effective attendance %, dues breakdown, TG clearance row, and subject-level clearance/eligibility summary from `subject_clearances` + `eligibility_results`. |

Authority is always resolved from the database: `tg_section_assignments` and `tg_student_assignments` for the active session. Cross-section TG access is denied (403); HOD has read authority; students get 403; anonymous requests get 401.

Completeness definition (documented in code): a TG record is `COMPLETE` only when fees status, ERP attendance total + present, and all four dues columns are non-null. An existing row missing any field is `PARTIAL`; no row is `MISSING`.

### Role alignment — migration `005_tg_role_alignment.sql` (applied)
The seed had an identity/authority mismatch: FAC005 (section B) and FAC007 (explicit students) held TG authority but lacked the `TG` role, while FAC001/FAC003 held the role with no TG authority. The migration grants `TG` to the real authorities and removes the stale grants; `pgSeed.ts` now seeds `FAC002/FAC005/FAC007` as `FACULTY + TG`. Authority tables remain the source of truth — the role only unlocks the module.

### Excel ownership hardening + honesty fix
- **Real security gap fixed:** `GET /imports/:id/preview` and `POST /imports/:id/apply` previously accepted any authenticated Faculty/TG actor for any import id (mapping already checked ownership). Both now reject non-uploaders unless the actor is HOD (403), with tests for cross-TG preview/apply.
- **Real UI honesty bug fixed:** the change detector hardcoded `counts.new: 0`, so the preview tile could never show newly created records. It now counts rows that will create a previously absent scope record. Existing field-level `changed` counts are unchanged (no double counting).

### Frontend
- `src/pages/tg/TgOverview.tsx` (`/tg`) — real TG aggregates: assignment stats, section coverage bars, dues/fees/attendance tiles, TG and subject clearance stage distributions, links to roster and TG Excel Sync.
- `src/pages/tg/TgStudentsPage.tsx` (`/tg/students`) — filterable roster (search, data completeness, dues state), real dues columns, completeness and TG-stage badges, and a student detail drawer with TG record, dues breakdown, remarks, clearance and subject eligibility table.
- `src/pages/faculty/ExcelSyncPage.tsx` — refactored with `mode: 'faculty' | 'tg'`. TG mode hides the subject selector, posts to `/api/excel/tg/upload`, shows TG-specific copy/field labels, and loads `TG_OVERALL` history. Faculty mode is unchanged.
- `src/components/layout/AppShell.tsx` — navigation now aggregates entries across **all** roles (deterministic HOD → FACULTY → TG → STUDENT order), so dual-role users (FAC002/FAC005/FAC007) see both Faculty and TG workspaces. Previously only `roles[0]` was rendered.
- Routes added: `/tg`, `/tg/students`, `/tg/excel` (TG mode).
- No fabricated numbers: every card, bar and table value comes from the APIs above.

## 2. Database Changes
- **Migration `005_tg_role_alignment.sql`** applied live:
  - `INSERT` TG role for FAC005 / FAC007 (`ON CONFLICT DO NOTHING`).
  - `DELETE` TG role from FAC001 / FAC003.
- No schema changes. TG views read existing Phase-1 tables: `tg_section_assignments`, `tg_student_assignments`, `tg_student_records`, `tg_clearances`, `subject_clearances`, `eligibility_results`, `students`, `sections`, `academic_sessions`.

## 3. Tests Run (actual results)
Command: `npm run test:tg` → **15/15 passed**. Full `npm test` → **72/72 passed**.

Coverage:
1. Real logins; FAC005 resolves as TG authority for section B from the DB.
2. Role alignment: TG role present for FAC002/FAC005/FAC007, absent for FAC001/FAC003.
3. Overview totals exactly match seeded fixtures (75 students; 1 complete, 1 partial, 73 missing; 1 fees-cleared; 1 outstanding; ₹500 total dues); only section B returned.
4. Roster per-student completeness, ERP attendance, fees, dues and summary.
5. Filters: completeness, outstanding/cleared dues, enrollment search.
6. COMPLETE student detail: TG record, effective attendance, zero dues, default clearance, subject summary consistency.
7. PARTIAL student detail: honest outstanding ₹500 and fees pending.
8. FAC002 (TG section A) roster excludes section B and cross-section detail is 403.
9. HOD department-wide overview/roster (151 students, 2 sections) and detail access.
10. Student token rejected (403), anonymous rejected (401).
11. Real TG workbook upload as FAC005: all nine TG columns auto-mapped, `AWAITING_CONFIRM`.
12. Preview contains only TG-owned fields; `counts.new = 3` for the three missing students.
13. Cross-TG preview and apply of FAC005's import are rejected (403) — verification of the ownership fix.
14. Apply writes real TG records: 3 missing students become complete with stored attendance/dues/remarks.
15. Post-apply overview/roster reflect the synchronized state (4 complete, 1 partial, 70 missing, 4 fees-cleared).

Bugs found and fixed while making the suite green (all real):
- Overview queries appended an unreferenced `sessionId` parameter → Postgres `could not determine data type of parameter $3`; removed the duplicate params.
- Preview `counts.new` hardcoded to 0 → implemented real row-level new-record counting.
- Preview/apply accepted imports uploaded by other users → ownership guard added.

Test-side issues (not product bugs): upload returns HTTP 201; one TypeScript initialization-order fix.

## 4. Known Limitations (documented, not hidden)
| Item | Note |
|---|---|
| TG actions | This phase is read-only for TG records; verify/return/forward workflow actions ship with the clearance phase (Phase 8). |
| Import history scope | `GET /api/excel/imports` filters by uploader; HOD sees only HOD-uploaded history, not every TG's history (Phase 6 can add an admin view). |
| Dues total | `total_dues` sums the four TG-owned dues columns only; fees status is reported separately (no fabricated fee amount). |
| TG Excel scope | TG uploads are restricted by authority tables at plan time; rows outside assignment are `INVALID`, never written. |
| Real workbooks | Suite uses generated workbooks; unrecognized headers safely gate behind the mapping step. |
| Browser E2E | Pages compile and call real APIs; automated browser tests arrive with Phase 12 QA. |

## 5. Next Phase Dependency
Phase 6 (HOD panel) can reuse: department-wide aggregate queries (already exercised via HOD access), the TG completeness/dues semantics, clearance stage distributions, and the dual-role navigation. Phase 8 will consume `tg_clearances` / `subject_clearances` for verify/forward actions; the ownership and audit patterns established here apply directly.
