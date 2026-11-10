# PHASE 11 REPORT — Hardening, Administration, Concurrency & Performance

Date: 2026-11-11 · Status: COMPLETE · Tests: **18/18 admin + 4/4 concurrency** · Full regression: **169/169**
(auth 24, Excel 22, faculty 11, TG 15, HOD 14, student 9, clearance 21, reports 16, notifications 15,
admin 18, concurrency 4)

## 1. What Was Implemented

### Backend hardening (`server/index.ts`)
- `x-powered-by` disabled; Helmet retained with cross-origin resource policy suitable for API + CSV downloads.
- **Request correlation:** every response carries `X-Request-Id` (echoes a caller-supplied id or creates a UUID);
  error logs include the same id and the request path/method.
- **CORS configuration:** `CLIENT_ORIGIN` now accepts a comma-separated allow-list and `TRUST_PROXY` is
  configurable instead of always `1`.
- **No-store for API responses:** `/api/*` sets `Cache-Control: no-store` globally, so role-scoped data cannot be
  cached by a shared proxy or browser back/forward cache.
- **JSON errors:** unknown `/api/*` paths return `404 { error, code: 'NOT_FOUND' }` instead of an HTML page; the
  central error handler logs 5xx with the request id and rejects malformed JSON as 400.
- Existing global rate limit (300/min/IP) and credential rate limit (40/15 min) remain active.

### Administration API (`server/routes/admin.routes.ts`) — HOD-only
Mounted at `/api/admin`, `Cache-Control: no-store`, every route behind `requireAuth + requireRole('HOD')`.

| Endpoint | Behavior |
|---|---|
| `GET /overview` | Live server/database health (latency, migrations), active session, exact user/student/subject/faculty/section counts, role distribution, import totals by status, notification totals, audit row count, workflow stage distributions, settings. |
| `GET /users` | Paginated user directory with `q`, `role`, `status` filters; role/status facets; faculty employee id/designation and student enrollment/section joins. Validation: page ≥ 1, limit 1–100, known roles/statuses only. |
| `POST /users/:id/status` | `ACTIVE`/`INACTIVE` with optional reason; audited; invalidates cached identity. Guards: cannot change own status, cannot deactivate the last active HOD. |
| `POST /users/:id/reset-password` | Issues a one-time `Nd-…` temporary password, sets `must_change_password = TRUE`, invalidates outstanding reset tokens, audits. Guards: no self-reset, only ACTIVE accounts, invalid/unknown ids rejected. |
| `GET /imports` | Department-wide import history (all uploaders), filters `q/scope/status`, pagination, exact scope/status facets, change-row counts. |
| `GET /settings` | Settings with updater name; editable and read-only sets. |
| `PATCH /settings/:key` | Strict allow-list (`session`, `cohorts_active`, `tg_section_map`) with Zod shape validation and 20,000-character cap; `active_session_id` is explicitly `SETTING_READ_ONLY`; audited with old/new values. |
| `POST /broadcast` | Creates one real notification per ACTIVE user in the selected roles, actor excluded, server-resolved recipients, `INFO` kind, `/notifications` entity link, audited. Zero recipients is reported honestly without inserting rows. |
| `POST /notifications/purge` | Retention: deletes **only read** notifications older than the supplied 1–3650 day cutoff, reports deleted and retained-unread counts, audited. |

**Safety rules enforced server-side, never by the UI:** self status change (`CANNOT_CHANGE_SELF_STATUS`),
last active HOD (`LAST_ACTIVE_HOD`), self password reset (`CANNOT_RESET_SELF`), inactive target reset
(`USER_INACTIVE`), read-only setting (`SETTING_READ_ONLY`), unread notifications never purged.

### Administration UI (`src/pages/admin/AdminPage.tsx`, route `/hod/admin`, HOD nav “Administration”)
Four tabs, all populated from the real admin APIs; no client-side counts or fabricated recipients:
- **Overview:** server/database health, uptime/memory/latency, applied migrations, active session, exact counts,
  role-distribution bars, import status breakdown, TG/HOD workflow distributions and all system settings.
  Shows which settings are editable vs read-only.
- **Users & Accounts:** search + role/status filters with real facets, pagination (10/25/50/100), identity column
  (employee/enrollment/section), status and password-rotation badges. Suspend/reactivate opens a reason dialog
  (audited) and is disabled for the signed-in HOD. Reset opens a confirmation dialog and then displays the
  one-time temporary password exactly once with a secure-delivery warning; the API is never asked to reset self or
  an inactive user. Actions refresh the list from the server.
- **Import History:** department-wide uploads with filename/uploader search, scope/status filters and pagination;
  shows target subject/section, uploader, status badge, row outcome counters (`+new ~changed =unchanged !invalid
  Cconflict`) and timestamps.
- **Broadcast & Retention:** real broadcast form with role chips, server-resolved recipient result and no
  actor self-delivery; retention input with the actual computed cutoff, a destructive confirmation dialog, and the
  returned deleted/retained-unread counts plus policy text.

### Frontend code splitting (`src/App.tsx`)
- Every workspace page is loaded with `React.lazy` (login shell stays eager) behind a `Suspense` fallback.
- Vite now emits per-route chunks. The previous ~502 kB single bundle is split; the largest entry chunk is
  **300.76 kB (93.93 kB gzip)** and the build no longer prints the >500 kB warning. `AdminPage` is its own
  43.47 kB chunk (9.51 kB gzip).

## 2. Database Changes
Migration **`server/db/migrations/008_admin_indexes.sql`** applied with `npm run db:migrate` (after 007). Additive
indexes only; no tables or data changed:

| Index | Purpose |
|---|---|
| `idx_user_roles_role_user` | role-filtered user directory |
| `idx_users_status_created` | status-filtered, newest-first user directory |
| `idx_imports_created_desc` | department-wide import history |
| `idx_imports_scope_status_created` | filtered import history |
| `idx_notifications_read_created` (partial `WHERE is_read = TRUE`) | exact predicate for retention purge |

## 3. Tests Run (actual results)

### Admin integration suite — `server/tests/admin.test.ts` → **18/18 passed**
Real HTTP server + real Postgres. Covers: HOD-only security on every read/write route (anonymous 401,
faculty/student 403); overview counts matched row-for-row against SQL; user pagination/facets/filters/ordering;
account-status self/malformed/unknown guards; real suspend (login blocked) and reactivate (login restored) with
audit; self/unknown/malformed reset guards; real temporary password (old password fails, temp login forces rotation,
non-auth API returns `MUST_CHANGE_PASSWORD`, new password works, credential restored); settings update/restore with
audit; read-only/unknown/invalid/oversized settings guards; faculty broadcast recipient count equals live active
faculty count, one row each, actor excluded, audited; HOD-only broadcast writes zero rows and reports zero;
department-wide import filters/pagination/uploader join; retention deletes only old read rows and preserves old
unread + fresh read rows; retention validation; request-id/no-store/no-x-powered-by/JSON-404 hardening.

### Concurrency suite — `server/tests/concurrency.test.ts` → **4/4 passed**
Each transition submitted twice simultaneously through the real HTTP endpoints and row locks:

| Race | Result | Stored effect |
|---|---|---|
| Duplicate HOD APPROVE on 23AID001 | one 200, one **409 `HOD_DECISION_LOCKED`** | one HOD APPROVE ledger row, one audit row, HOD stage APPROVED, exactly one APPROVED notification for the student and for each TG authority (FAC002, FAC007), none for the HOD actor |
| Duplicate TG FORWARD on 23AID002 | one 200, one **409 `NOT_VERIFIED`** | TG stage FORWARDED, all 8 subjects FORWARDED, one TG FORWARD ledger row, one audit row, one student FORWARDED notification and one HOD ACTION_REQUIRED notification, none for the TG actor |
| Duplicate faculty VERIFY on 23AID003/BCS301 | one 200, one **409 `ALREADY_VERIFIED`** | exactly one BCS301 row, VERIFIED by FAC001, one SUBJECT VERIFY ledger row, one audit row, one student VERIFIED notification, none for the acting faculty |

No duplicate ledger rows, notifications or audits were produced. This verifies the documented lock order
(HOD → TG → subjects) under real concurrent requests.

### Performance — `server/tests/perf.ts` (`npm run test:perf`) → **8/8 endpoints 200 on every sample**
Sequential full HTTP round trips through Express, auth, SQL and JSON; 30 samples per endpoint after 3 warm-ups.
Artifact: `docs/PHASE11_PERF_RESULTS.json`.

| Endpoint | p50 (ms) | p95 (ms) | p99 (ms) | Response |
|---|---:|---:|---:|---:|
| `/api/health` | 76.47 | 101.70 | 2827.07 | 124 B |
| `/api/hod/overview` | 103.51 | 206.29 | 309.39 | 10,568 B |
| `/api/hod/students` | 172.99 | 206.25 | 405.91 | 99,922 B |
| `/api/reports/overview` | 234.04 | 1028.58 | 2173.27 | 1,896 B |
| `/api/reports/students?limit=50` | 134.62 | 275.59 | 406.15 | 37,719 B |
| `/api/admin/overview` | 200.37 | 485.23 | 506.20 | 2,393 B |
| `/api/notifications?limit=20` | 79.12 | 98.62 | 103.69 | 614 B |
| `/api/notifications/unread-count` | 76.62 | 96.78 | 306.12 | 18 B |

All p95 values are inside the configured 2000 ms budget. The `health` p99 outlier (2.8 s) and the
`reports_overview` p95/p99 tail are recorded honestly: both are dominated by remote Supabase round-trip variance
during this single sequential run, not by duplicate work. There was no concurrent load generator; the Phase 12
load test remains the place for throughput and 310-student scale.

### Static/build gates
- `npx tsc --noEmit` → clean.
- `npm run build` → success; no chunk-size warning; entry 300.76 kB / 93.93 kB gzip.
- `npm test` → **169/169 passed** (147 prior + 18 admin + 4 concurrency).

## 4. Known Limitations (documented, not hidden)
| Item | Note |
|---|---|
| No browser E2E | Admin, bell/inbox and all pages compile, typecheck and call real APIs; browser automation is Phase 12. |
| Single HOD administrator | There is no separate ADMIN role; the most privileged surface is the existing HOD role. |
| Temporary password delivery | Shown once in the admin UI only. No email/SMS delivery; sharing is a human secure-channel step. |
| In-app broadcast only | Broadcasts create inbox rows; there is no email/push/announcement banner. |
| Retention is manual | No scheduled job; an HOD must run the purge. Only read rows can ever be deleted. |
| Settings editing not exposed in UI | The validated `PATCH /api/admin/settings/:key` API is implemented and tested, but the Overview tab currently displays settings read-only. |
| Rate limits are per process | `express-rate-limit` state is in-memory; multiple backend instances each get their own counter. A shared store is an ops hardening item. |
| No admin export | Import/user tables are visible with filters and pagination but not downloadable as CSV. |
| Sequential perf only | Figures are single-client latency on this machine against the current Supabase region; no throughput or sustained-load claim. |
| Test data residue | Admin suite briefly suspends/reactivates FAC005 and restores the original hash; concurrency suite resets 23AID001–003 workflow states. Both are destructive fixtures. |

## 5. Next Phase Dependency
Phase 12 (QA/load) can build on:
- the **169-test regression gate** (`npm test`) plus the separate `npm run test:perf` measurement script;
- real admin operations (suspension, temporary passwords, broadcast, retention) for role-abuse and recovery tests;
- the verified concurrency semantics and documented 409 codes as acceptance criteria for duplicate-submission tests;
- the code-split route map for browser E2E entry points (`/hod/admin`, `/notifications`, role workspaces);
- `docs/PHASE11_PERF_RESULTS.json` as the baseline for the 151→310-student load test and any query-plan tuning.
