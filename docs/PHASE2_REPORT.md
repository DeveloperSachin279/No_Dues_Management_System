# PHASE 2 REPORT — Authentication, Roles & Permission Architecture

Date: 2026-11-06 · Status: COMPLETE · git checkpoint: Phase 0–1 baseline committed before edits

## 1. What Was Implemented

### Backend
| Capability | Detail |
|---|---|
| Login | `POST /api/auth/login` — username **or** email + bcrypt password; returns authority-free JWT (sub only) |
| Identity freshness | roles + active-status re-fetched from DB per request (60s identity cache) — **role revocation is immediate, tokens carry no authority** |
| Role model | HOD / FACULTY / TG / STUDENT via `user_roles`; dual-role users verified (FAC002 = FACULTY+TG) |
| Guards | `requireAuth`, `requireRole`, `requireFacultySubject`, `requireTgForStudent`, `assertStudentSelf` — resource checks are DB-backed, never wire-supplied |
| Forced rotation | `must_change_password` blocks **every** endpoint except `POST /api/auth/change-password` until password changed |
| Password reset | `forgot-password` → SHA-256-hashed single-use 30-min token → `reset-password` consumes once (replay rejected) |
| Audit events | LOGIN, LOGIN_FAILED, PASSWORD_CHANGED, PASSWORD_RESET_REQUESTED/COMPLETED, LOGOUT |
| Harden | helmet, CORS allowance list, global 300/min + auth 40/15min rate limits, 501 stubs for not-yet-built module namespaces (never silent 404s), graceful shutdown, structured JSON logs, fragile-JWT-secret-from-env (generated; no default fallback) |
| Legacy rollback | old entry preserved as `server/index.legacy.ts` (unmounted) |

### Frontend
- React Router replaces tab-state SPA; role-aware shell (`AppShell`) with persistent sidebar, top bar, auth-gated routes
- `AuthContext` rewrite: login / me / change-password / logout, forced-rotation gate surfaced in login page
- API client: typed fetch wrapper, token injection, error normalization
- Role overview page renders **only real `/api/auth/me` data** (no fake dashboard numbers)

## 2. Database Changes
- **Migration 003_auth_infra.sql**: `users.must_change_password` (default TRUE, matching seeded default passwords) + `password_reset_tokens` (hashed, expiring, single-use) with RLS + privilege revocation

## 3. Tests Run (actual results)
`node --import tsx server/tests/auth.test.ts` → **24/24 passed** (after 2 honest fixes):
1. Fixed real bug: login hydrated identity-cache with profile-less user → `/me` roles/profile now always DB-fresh
2. Test-side: HOD is also enrolled in forced rotation (by design) — test rotates HOD before asserting access
3. Made test fixtures idempotent (restore seeded credentials per run)

Coverage: 5 roles log-in + wrong-password rejection; forced-rotation gate; rotation flow; old-password invalidation; forged token rejection; unauthenticated rejection; dual-role claims; reset end-to-end; reset replay blocked; audit events present; RBAC namespace contract; rate-limiter 429.

## 4. Known Limitations (documented, not hidden)
| Item | Note |
|---|---|
| Reset-token delivery | DEV-mode returns token in response for testability. **Production must configure SMTP/email** before go-live (collector: Phase 13). Enumeration-safe (always 200). |
| Token storage | Bearer token in `localStorage` (documented trade-off); cookie-based rotation candidate for Phase 13 hardening |
| Password policy | min 8 chars enforced by Zod both sides; complexity rules configurable later |

## 5. Next Phase Dependency
Phase 3 consumes: `db` adapter (`withTransaction`, `acquireLock`), audit service, faculty/TG guards — all live and tested.
