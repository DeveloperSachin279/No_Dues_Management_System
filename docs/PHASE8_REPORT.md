# PHASE 8 REPORT — Clearance Workflow (Faculty → TG → HOD)

Date: 2026-11-10 · Status: COMPLETE · Tests: **21/21 new** · Full regression: **116/116**
(auth 24, Excel 22, faculty 11, TG 15, HOD 14, student 9, clearance 21)

## 1. What Was Implemented

### Backend — `server/routes/clearance.routes.ts` (mounted at `/api/clearance`)
This is the only module that writes workflow state. Every transition is transactional, authorized from live DB relationships, row-locked, recorded in the append-only `approval_actions` ledger and written to `audit_logs`.

| Endpoint | Role | Body | Behavior |
|---|---|---|---|
| `POST /api/clearance/subjects/:subjectId/students/:studentId/action` | FACULTY | `{ action: 'VERIFY' \| 'RETURN', sectionId, remarks? }` | Per-student×subject clearance. Requires an active student in the current session, the requested section matching the student, an active subject, and a real `faculty_subject_assignments` row for **faculty × subject × section**. |
| `POST /api/clearance/tg/students/:studentId/action` | TG | `{ action: 'VERIFY' \| 'FORWARD' \| 'RETURN' \| 'BLOCK', remarks? }` | Per-student×session TG clearance. Authority is resolved from `tg_section_assignments` or `tg_student_assignments` for the active session — a TG from another section is denied. |
| `POST /api/clearance/hod/students/:studentId/action` | HOD | `{ action: 'APPROVE' \| 'REJECT' \| 'RETURN', remarks? }` | Department-wide final decision on `hod_approvals`. |

### Transition rules (enforced server-side, never trusted from the UI)
**Faculty**
- `VERIFY` → `VERIFIED` from any stage except `BLOCKED`, `VERIFIED` without a stale marker, or `FORWARDED` without a stale marker. A stale `VERIFIED`/`FORWARDED` row may be re-verified and the stale marker is cleared.
- Verification snapshots the current eligibility status into `subject_clearances.eligibility_status` (not gated on eligibility; data availability is what is being certified).
- `RETURN` → `RETURNED_FOR_CORRECTION` requires remarks; allowed from `NOT_STARTED`, `DATA_PENDING`, `DATA_AVAILABLE`, `PENDING_VERIFICATION`, `VERIFIED`, `RETURNED_FOR_CORRECTION`; not from `FORWARDED` or `BLOCKED`. Clears `verified_at`/`verified_by` and the stale marker.
- Remarks are capped at 2000 characters.

**TG**
- `VERIFY` → `VERIFIED` requires complete TG-owned data (fees status, ERP totals/present, all four dues heads non-null); not allowed from `BLOCKED`/`FORWARDED`; a non-stale `VERIFIED` row is `409 ALREADY_VERIFIED`. Clears a stale marker.
- `FORWARD` → `FORWARDED` requires prior TG `VERIFIED`, no stale TG marker, complete TG data, fees cleared, zero total dues, **and** every expected subject clearance present, in `VERIFIED`/`FORWARDED`, and non-stale. It promotes `VERIFIED` subject rows to `FORWARDED` and resets an HOD `RETURNED_FOR_CORRECTION` row to `PENDING` for a fresh review.
- `RETURN` → `RETURNED_FOR_CORRECTION` and `BLOCK` → `BLOCKED` require remarks. A blocked case is terminal for TG actions.
- TG actions are refused after a final HOD decision (`APPROVED`, `REJECTED`, `FORM_FORWARDED`, `CERTIFICATE_ISSUED`).

**HOD**
- `APPROVE` → `APPROVED` requires TG stage `FORWARDED` (not stale), complete TG data, fees cleared, zero dues, and all subject clearances cleared/non-stale.
- `REJECT` → `REJECTED` and `RETURN` → `RETURNED_FOR_CORRECTION` require remarks.
- Decisions are accepted only from `PENDING`/`RETURNED_FOR_CORRECTION`; decoded decisions are locked (`409 HOD_DECISION_LOCKED`).
- HOD `RETURN` also sets the TG clearance to `RETURNED_FOR_CORRECTION`, reopening TG work.

### Validation and error codes
`INVALID_ID`, `SECTION_REQUIRED`, `SECTION_MISMATCH`, `INVALID_ACTION`, `REMARKS_REQUIRED`, `REMARKS_TOO_LONG`, `ALREADY_VERIFIED`, `ALREADY_FORWARDED`, `ALREADY_BLOCKED`, `CLEARANCE_BLOCKED`, `TG_DATA_INCOMPLETE`, `NOT_VERIFIED`, `STALE_CLEARANCE`, `FEES_PENDING`, `DUES_OUTSTANDING`, `SUBJECT_CLEARANCES_MISSING`, `SUBJECTS_NOT_CLEARED`, `STALE_SUBJECT_CLEARANCES`, `TG_NOT_FORWARDED`, `HOD_DECISION_LOCKED`.

### Concurrency and integrity
- Every action runs in `db.withTransaction` with `SELECT … FOR UPDATE` row locks.
- Lock order is standardized: **HOD → TG → subject rows** in all three paths, preventing TG/HOD action deadlocks.
- Missing workflow rows are auto-created with `INSERT … ON CONFLICT (…) DO NOTHING` and then locked, so a first action on a student with no prior row is safe.
- Every transition appends to `approval_actions` with actor, role, record type/id, entry stage, exit stage and reason, and writes an `audit_logs` row (`SUBJECT_CLEARANCE_VERIFIED`, `SUBJECT_CLEARANCE_RETURNED`, `TG_CLEARANCE_<ACTION>`, `HOD_APPROVAL_<ACTION>`).
- No schema change was needed.

### Supporting backend changes
- `server/routes/faculty.routes.ts` — roster now returns `clearance_stage`, `clearance_remarks`, `clearance_stale_reason`, `clearance_verified_at`; detail returns the full `clearance` row.
- `server/index.ts` — mounts `/api/clearance`; `clearance` removed from the 501 stub list (`reports`, `notifications`, `audit`, `admin` remain).

### Frontend
- `src/pages/faculty/FacultySubjectPage.tsx`
  - Clearance badge column in the roster (stage + stale marker).
  - Detail drawer action panel: current stage, stale reason, remarks textarea, Verify / Return-for-correction buttons, real API calls, refresh of roster + drawer after each action, inline errors.
- `src/pages/tg/TgStudentsPage.tsx`
  - Detail drawer action panel: live prerequisite checklist (TG data complete, fees cleared, zero dues, all subject clearances cleared), remarks, Verify / Forward to HOD / Return / Block buttons.
  - Forward disabled until the server-equivalent prerequisites are green; Verify disabled for blocked/forwarded/non-stale verified cases; Block disabled for forwarded/blocked cases.
  - Page-level success/error notices; roster and drawer refreshed after an action.
- `src/pages/hod/HodStudentsPage.tsx`
  - Detail drawer HOD decision panel: TG-forwarded / data-complete / fees / zero-dues / subjects-cleared checklist, remarks, Approve / Reject / Return-to-TG buttons.
  - Approve disabled unless every prerequisite is satisfied; rejected/approved/issued cases show a locked-decision message instead of the form.
  - Roster + drawer refresh after each decision; page-level notice banner.
- All displayed values come from the real endpoints; the UI never fabricates a stage and lets the server reject invalid transitions.

## 2. Database Changes
- **None.** Phase 8 uses the Phase 1 schema: `subject_clearances`, `tg_clearances`, `hod_approvals`, `approval_actions`, `audit_logs`, `tg_student_records`, `eligibility_results`, `subjects`, `faculty_subject_assignments`, `tg_section_assignments`, `tg_student_assignments`, `students`, `academic_sessions`.
- No migration file was added.

## 3. Tests Run (actual results)
Command: `npm run test:clearance` → **21/21 passed**.
Full `npm test` → **116/116 passed** (auth 24, Excel 22, faculty 11, TG 15, HOD 14, student 9, clearance 21).
`npx tsc --noEmit` → clean. `npm run build` → Vite production build succeeded.

Fixture: five section-A students (`23AID001`–`23AID005`) reset into deterministic states, then mutated in sequence so complete chains are exercised:
- S1: missing TG clearance (auto-create), all subjects pending, then faculty verify/return/stale re-verify, TG verify, a blocked forward, block.
- S2: complete data, all subjects verified → TG verify → forward (8 subjects promoted) → HOD approve → student portal shows `CLEARED`.
- S3: partial TG data → TG verify rejected; HOD approve before forward rejected; HOD reject with remarks and lock.
- S4: TG forward → HOD return → TG re-verify/re-forward → HOD row reset to `PENDING`.
- S5: complete data but fees pending → forward rejected with `FEES_PENDING`.

Coverage:
1. Fixture sanity: real logins, section-A students, 8 subjects, real FAC001 subject assignment and FAC002 TG-section-A authority.
2. Faculty security: unassigned faculty, wrong-subject faculty, HOD, students and anonymous denied; section mismatch 409.
3. Faculty validation: invalid action, missing/oversized RETURN remarks, malformed ids, unknown student.
4. Faculty verify: stage transition, eligibility snapshot, actor/timestamp, ledger entry, audit row.
5. Faculty repeat verify → `409 ALREADY_VERIFIED`, no state change.
6. Faculty return: remarks stored, verification cleared, ledger appended.
7. Faculty re-verify clears a stale marker.
8. TG security: non-TG faculty, TG of the other section, HOD, students, anonymous denied.
9. TG verify auto-creates a missing clearance row and records the ledger entry.
10. TG forward blocked while other subject clearances are pending (`SUBJECTS_NOT_CLEARED`) and names the pending subjects.
11. TG block: remarks required, stage stored, subsequent verify returns `CLEARANCE_BLOCKED`.
12. TG verify with incomplete data → `TG_DATA_INCOMPLETE`, stage unchanged.
13. HOD approve before TG forward → `TG_NOT_FORWARDED`, stage unchanged.
14. HOD reject: remarks required, decision actor/timestamp/remarks stored; repeat decision → `HOD_DECISION_LOCKED`.
15. Happy path: TG verify → forward promotes all 8 subject rows → HOD approve; repeated approve locked.
16. Student portal reflects the approved case as `CLEARED` with `VERIFY`, `FORWARD`, `APPROVE` history and actor names.
17. TG forward with pending fees → `FEES_PENDING`, stage stays `VERIFIED`.
18. HOD return: remarks required, TG reopened; TG re-verify + re-forward resets HOD to `PENDING` and clears decision fields.
19. HOD security: faculty/TG/student 403, anonymous 401, malformed id 400, unknown student 404.
20. Locked states: forwarded subject clearances cannot be verified or returned by faculty.
21. Ledger/audit integrity: the S2 chain has exactly 3 actions with exact role/stage values; HOD approve and TG forward audit rows exist.

One test-only fix was needed during development: `audit_logs.entity_id` is TEXT while `hod_approvals.id` is UUID, so the assertion casts `id::text`. No product bug was found; the suite passed on the rerun.

## 4. Known Limitations (documented, not hidden)
| Item | Note |
|---|---|
| No reopen action | TG `BLOCKED` and HOD `REJECTED` states are terminal from the UI. A future admin/reopen flow is required to reverse them. |
| No HOD bulk approve | Decisions are per student; bulk operations arrive with reporting/admin tooling. |
| No notifications | Actors see changes on refresh; event-driven notifications are Phase 9–11 scope. |
| No browser E2E | UI compiles and calls real APIs; automated browser tests arrive in Phase 12. |
| No certificate/form step yet | HOD `APPROVED` is the final state currently; `FORM_FORWARDED` / `CERTIFICATE_ISSUED` stages exist in the schema for later phases. |
| Audit viewer absent | Rows are written and queryable, but no audit UI is exposed yet (`/api/audit` remains a 501 stub). |

## 5. Next Phase Dependency
Phase 9–11 (reports, notifications, audit hardening, concurrency/performance) can build directly on:
- the append-only `approval_actions` ledger (exact entry/exit stages, actor, reason) for timelines and audit reports;
- the `audit_logs` rows written by every workflow transition;
- the deterministic stage vocabulary and prerequisite rules verified here;
- the per-student×subject and per-student×session workflow tables, so report queries can join one authoritative state instead of recomputing transitions;
- the row-lock order (HOD → TG → subjects), which any future bulk action must preserve.
