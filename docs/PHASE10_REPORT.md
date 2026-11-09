# PHASE 10 REPORT — Notifications from Real Workflow Events

Date: 2026-11-10 · Status: COMPLETE · Tests: **15/15 new** · Full regression: **147/147**
(auth 24, Excel 22, faculty 11, TG 15, HOD 14, student 9, clearance 21, reports 16, notifications 15)

## 1. What Was Implemented

### Backend — notification service
`server/services/notificationService.ts` turns real workflow transitions into in-app notifications.

- **Transactional:** `notifyClearanceEvent()` runs on the caller's transaction client, so the stage change, ledger
  row, audit entry and notifications commit or roll back together. A failed or rejected workflow action never
  leaves a notification behind.
- **Live recipient resolution:** student recipients come from `students.user_id`; TG recipients are resolved from
  the real `tg_student_assignments` / `tg_section_assignments` authority (so a co-TG is included and another
  section's TG is excluded); HOD recipients come from active `HOD` role assignments. The browser never supplies a
  recipient.
- **Actor exclusion:** the acting user is never notified of their own action; duplicate recipients are collapsed
  to one notification per event.
- **Copy from stored data only:** student name, enrollment number, subject code/name, stage and the optional
  remarks (trimmed to 280 characters with an ellipsis) are the only inputs. No stage or outcome is invented.
- **Entity reference:** every row stores `{ entity:'CLEARANCE', record_type, action, stage, student_id,
  enrollment_number, student_name, subject_id, subject_code, url }` where `url` is the recipient-appropriate
  workspace route (`/student`, `/tg/students`, `/hod/students`).

Event matrix implemented:

| Record | Action | Student | TG authority | HOD |
|---|---|---|---|---|
| SUBJECT | VERIFY | ✓ (`VERIFIED`) | — | — |
| SUBJECT | RETURN | ✓ (`ACTION_REQUIRED`, reason) | — | — |
| TG | VERIFY | ✓ (`VERIFIED`) | — | — |
| TG | FORWARD | ✓ (`FORWARDED`) | — | ✓ (`ACTION_REQUIRED`) |
| TG | RETURN | ✓ (`ACTION_REQUIRED`, reason) | — | — |
| TG | BLOCK | ✓ (`BLOCKED`, reason) | — | ✓ (`BLOCKED`, reason) |
| HOD | APPROVE | ✓ (`APPROVED`) | ✓ (`APPROVED`) | — (actor) |
| HOD | REJECT | ✓ (`REJECTED`, reason) | ✓ (`REJECTED`, reason) | — (actor) |
| HOD | RETURN | ✓ (`ACTION_REQUIRED`, reason) | ✓ (`ACTION_REQUIRED`, reason) | — (actor) |

Notification kinds: `ACTION_REQUIRED`, `VERIFIED`, `FORWARDED`, `APPROVED`, `REJECTED`, `BLOCKED`, `INFO`
(`INFO` is available for future system events; workflow events use the specific kinds above).

### Backend — `/api/notifications` (any authenticated role, self-scoped)
| Endpoint | Behavior |
|---|---|
| `GET /api/notifications` | Own inbox, newest first. `page` ≥ 1, `limit` 1–50 (default 20), optional `unread=true|false|1|0`. Returns `{ notifications, unread_count, pagination:{page,limit,total,pages} }`. |
| `GET /api/notifications/unread-count` | `{ unread_count }` for the header badge; lightweight and polled. |
| `POST /api/notifications/:id/read` | Marks one **own** row read and returns `{ notification, unread_count }`. Non-UUID → `400 INVALID_ID`; another user's id or unknown id → `404 NOT_FOUND` (no existence leak). Repeated marks are idempotent. |
| `POST /api/notifications/read-all` | Marks all own unread rows read; returns `{ updated, unread_count: 0 }`. |

All responses set `Cache-Control: no-store`. Anonymous requests → 401. The UPDATE statements are always scoped by
`user_id`, and the list query filters by `user_id`, so one user can never read or mutate another user's inbox.

### Workflow integration
All seven workflow transition branches now call the notification service inside their existing transaction:
faculty `VERIFY` / `RETURN`, TG `VERIFY` / `FORWARD` / `RETURN` / `BLOCK`, HOD `APPROVE` / `REJECT` / `RETURN`.
No new write path exists outside `clearance.routes.ts`; no notification is produced by a read or a failed action.

### Frontend
- `src/components/layout/NotificationBell.tsx` — header bell for every role:
  - polls `/api/notifications/unread-count` every 30 seconds and on mount;
  - opens a dropdown with the latest six real notifications;
  - kind badge, relative time, unread dot, message preview and entity context;
  - marks one or all read through the API, updates the badge from the server response, and navigates to the
    recipient's workspace when the stored `entity_ref.url` is an internal route;
  - closes on outside click/Escape; polling failures never break the workspace.
- `src/pages/notifications/NotificationsPage.tsx` — full inbox:
  - All / Unread tabs with the real unread count;
  - server-side pagination (10/20/50 per page) and refresh;
  - mark one read, mark all read, success/error notices;
  - kind badges, unread highlighting, full message, entity context (enrollment, subject, record type, stage),
    relative + absolute timestamps and an **Open** action using the stored internal URL;
  - server-documented ownership behavior: marking a foreign id fails with 404.
- `src/App.tsx` — `/notifications` route inside the authenticated shell.
- `src/components/layout/AppShell.tsx` — **Notifications** nav entry for HOD, FACULTY, TG and STUDENT (deduplicated
  for dual-role users by the existing path-based nav merge), and the bell mounted in the header.

## 2. Database Changes
Migration **`server/db/migrations/007_notifications.sql`** applied successfully (`npm run db:migrate`), after
006. Additive indexes only; no table/data changes:

| Index | Purpose |
|---|---|
| `idx_notifications_user_created` | per-user inbox ordering |
| `idx_notifications_user_unread_created` (partial `WHERE is_read = FALSE`) | unread badge count and unread-only filter |

The `notifications` table already existed in `001_foundation.sql` with
`(id, user_id, title, message, kind, entity_ref, is_read, created_at)`; no schema invention was needed.

## 3. Tests Run (actual results)
Commands and results:
- `npm run test:notifications` → **15/15 passed**
- `npm test` → **147/147 passed** (auth 24, Excel 22, faculty 11, TG 15, HOD 14, student 9, clearance 21,
  reports 16, notifications 15)
- `npx tsc --noEmit` → clean
- `npm run build` → Vite production build succeeded (one chunk-size warning, see limitations)

Fixture: the suite resets four section-A students (`23AID001–23AID004`), clears the inboxes of those students,
FAC001/FAC002/FAC005/FAC007 and the HOD, and seeds:
- S1: complete TG data, all subjects verified, TG `NOT_STARTED`, HOD `PENDING` → drives the full chain.
- S2: `FORWARDED`, ready for an HOD return.
- S3: `NOT_STARTED`, ready for an HOD reject.
- S4: `NOT_STARTED`, ready for a TG block.

Coverage:
1. Fixtures: real logins for HOD/four faculty/four students, 151 active students, 8 subjects, FAC001 assigned to
   BCS301-A, FAC002 section-A TG, FAC007 explicit TG for 23AID001, all inboxes start empty.
2. Security: anonymous 401 on list/count/read/read-all; every role reads only its own (empty) inbox.
3. Faculty RETURN: exactly one student notification with subject code, reason, `ACTION_REQUIRED`, unread,
   `entity_ref.url = /student`; faculty actor, TG and HOD receive nothing.
4. Faculty VERIFY: second notification with `VERIFIED` / stage; a repeat VERIFY returns `409 ALREADY_VERIFIED` and
   writes no extra notification (transaction rollback proof).
5. TG VERIFY: student-only notification; the acting TG and the co-TG receive nothing.
6. TG FORWARD: student `FORWARDED` + exactly one HOD `ACTION_REQUIRED` with enrollment in copy and
   `/hod/students` URL; other-section TG and acting TG receive nothing.
7. HOD APPROVE: student `APPROVED`; both FAC002 and FAC007 (section TG + explicit co-TG) get one `APPROVED` row
   with `/tg/students`; HOD actor's inbox is unchanged; FAC005/FAC001 receive nothing.
8. Inbox API: exact totals (S1 5, HOD 1, FAC002 1, FAC001 0), unread filter, newest-first ordering, response shape.
9. Mark one read: owner succeeds, unread drops 5→4, repeat mark idempotent, unread filter and count endpoint agree.
10. Ownership/validation: another user's id → 404 and no count change; malformed UUID → `400 INVALID_ID`;
    `page=0`, `limit=51`, non-numeric limit, bad `unread` → 400; unknown UUID → 404.
11. HOD RETURN on S2: student + both TG authorities notified with reason and correct URLs; HOD actor not notified.
12. HOD REJECT on S3: student + both TG notified with `REJECTED` and reason; TG inbox reaches 3.
13. TG BLOCK on S4: student + HOD notified with reason, HOD URL, student URL; blocking TG and co-TG receive nothing.
14. Mark all read: user-scoped (`updated=4`), S1 unread becomes 0, S2/HOD/TG inboxes untouched, FAC001 `updated=0`.
15. Pagination: 5 rows split 2/2/1 across 3 pages with unique ids and newest-first ordering; HOD 2 pages of 1.

The fixture leaves deterministic notification rows and workflow states for S1–S4; it is intentionally destructive
and runs last in `npm test`.

## 4. Known Limitations (documented, not hidden)
| Item | Note |
|---|---|
| In-app only | No email, SMS, push or scheduled digest delivery. Notifications exist only in the database and UI. |
| Polling, not push | The bell polls every 30s; there is no WebSocket/SSE. Badge freshness is bounded by the poll interval. |
| No notification preferences | Every event in the matrix is mandatory; users cannot mute kinds or channels. |
| No read receipts for actors | Senders cannot see whether a recipient opened a notification. |
| No retention/archival | Rows accumulate; there is no cleanup job. |
| No dedupe across events | Each real transition creates its own row by design; repeated legitimate actions produce repeated rows. |
| No browser E2E | Bell and inbox compile, typecheck and call the real APIs; automated browser tests are Phase 12 scope. |
| Build chunk warning | The single Vite bundle is ~502 kB (126 kB gzip) and now exceeds the 500 kB warning threshold; route-level code splitting is a Phase 11/12 hardening item. |
| Test data residue | The notifications suite clears fixture inboxes and resets four students' workflow; run it only where a reset is acceptable. |
| No admin broadcast | `/api/admin` is still a 501 stub; system-wide announcements are not implemented. |

## 5. Next Phase Dependency
Phase 11 (hardening/admin/concurrency/performance) can build on:
- the notification event matrix and transactional insert path (no new notification writes needed to add admin
  alerts);
- `notifications` indexes from 007 for admin digests and cleanup queries;
- the still-unimplemented `/api/admin` namespace as the natural home for retention, broadcast and operational
  controls;
- the measured build-size warning and 30s polling interval as concrete performance-tuning inputs;
- the Phase 9/10 test fixtures and `npm test` ordering as the regression gate for hardening changes.
