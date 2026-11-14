# Deployment & Operations Runbook

Target topology: **one Node.js service** serves the Express API and the built React SPA, backed by
**Supabase PostgreSQL** and the private **Supabase Storage** bucket `excel-workbooks`. TLS terminates at a
reverse proxy (nginx/Caddy) or the hosting platform.

```
Internet ──TLS──▶ Reverse proxy ──▶ Node (dist-server/index.js, PORT 5000)
                                      ├── /api/*  Express JSON API
                                      ├── /assets/* immutable Vite assets
                                      └── *        index.html (SPA, no-store)
                                              │
                                              ├── Supabase PostgreSQL (pg pool, TLS)
                                              └── Supabase Storage (service-role key, server only)
```

## 1. Prerequisites

- Node.js **22+** and npm 10+.
- A Supabase project (PostgreSQL 15+). Record the database password and project URL.
- A private Storage bucket named **`excel-workbooks`** (the seed creates it idempotently).
- A reverse proxy or platform with HTTPS. Upload limit at the proxy: **30 MB** (application limit is 25 MB).
- Outbound HTTPS from the app host to Supabase.

## 2. Environment Variables

Copy `server/.env.example` to `server/.env` (or inject the same variables through your platform). The loader
also reads a root `.env`, but `server/.env` wins because it is loaded first.

| Variable | Required | Rule |
|---|---|---|
| `NODE_ENV` | yes | `production` enables validation, safe errors, static SPA hosting and forced rotation on seeded users. |
| `PORT` | no | Default `5000`; integer 1–65535. |
| `SERVE_STATIC` | no | Default `1` in production. `1` serves `dist/`; `0` for API-only/split frontend. |
| `TRUST_PROXY` | no | Number of trusted proxy hops; default `1`. Required for correct client IPs and rate limits behind nginx. |
| `LOG_LEVEL` | no | `info` (default) or `debug`. Debug logs request metadata; avoid in production. |
| `DATABASE_URL` | yes* | Supabase PostgreSQL URI. Prefer the **session pooler or direct** connection. |
| `SUPABASE_URL` | yes | `https://<project-ref>.supabase.co`. |
| `SUPABASE_DB_PASSWORD` | alternative* | Used only when `DATABASE_URL` is absent. |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Server-only key used for Storage. **Never expose to the browser.** |
| `JWT_SECRET` | yes | At least 32 characters; generate with `openssl rand -hex 32`. Rotating it logs out every session. |
| `CLIENT_ORIGIN` | split only | Comma-separated `https://` origins when `SERVE_STATIC=0`. Never `*`. |
| `RETURN_RESET_TOKEN_IN_DEV` | no | Ignored in production by design; unset it. |

\* `DATABASE_URL` **or** (`SUPABASE_URL` + `SUPABASE_DB_PASSWORD`) must be present.

Startup fails with a list of missing/unsafe variables if production configuration is invalid. It also fails if
`SERVE_STATIC=1` and `dist/index.html` is absent.

## 3. First Deployment

```bash
# 1. Install exact dependency tree
npm ci

# 2. Configure secrets
cp server/.env.example server/.env
chmod 600 server/.env
# edit server/.env: NODE_ENV=production, DATABASE_URL, SUPABASE_*, JWT_SECRET

# 3. Apply migrations 001–008 in order (idempotent, tracked in _migrations)
npm run db:migrate

# 4. Load real institutional master data (empty database only)
npm run db:onboard:template     # generate the headers-only workbook
# fill it from the institution's records, then dry-run + import:
npm run db:onboard -- --file docs/templates/master-data-template.xlsx --password "<temporary>" --dry-run
npm run db:onboard -- --file docs/templates/master-data-template.xlsx --password "<temporary>"

# 5. Build client and compiled server
npm run build

# 6. Start the service
NODE_ENV=production npm start
```

`npm run db:seed` is **development/demo data only** (1 HOD, 9 faculty, 151 students). Never run it on a
production database. `db:onboard` refuses a non-empty target, creates no academic marks, and marks every
account `must_change_password`. Faculty/TG academic and dues data is then uploaded through the UI.

For a production install without dev dependencies, run the build on a CI/build host, ship `dist/`,
`dist-server/`, `server/db/migrations/`, `package.json` and `node_modules`, then use:

```bash
npm run db:migrate:prod   # compiled migration runner
npm run db:seed:prod      # compiled seed (first deploy only)
npm start                 # compiled server
```

### Demo seed accounts (development only)

| Account | Initial password | Role |
|---|---|---|
| `hod` | `hod123` | HOD |
| `fac001` … `fac009` | `fac123` | FACULTY (FAC002/FAC005/FAC007 also TG) |
| `23aid001` … `23aid151` | `student123` | STUDENT |

Seeded users are inserted with `must_change_password = TRUE`. Never use this seed in production. Real
accounts are created by `db:onboard` with the operator-supplied temporary password.

### Real data onboarding, backup and reset

```bash
npm run db:onboard:template        # headers + instructions only; no sample people
npm run db:backup                  # NDJSON per table under backups/ndms-<timestamp>/
npm run db:reset -- --confirm=RESET-DEMO-DATA
# NODE_ENV=production additionally requires --allow-production after reviewing the backup

npm run db:onboard -- --file <master.xlsx> --password "<12+ chars, upper/lower/digit>" --dry-run
npm run db:onboard -- --file <master.xlsx> --password "<12+ chars, upper/lower/digit>"
```

The importer validates the whole workbook before writing and runs in one transaction. It creates the
department, session, semester, sections, subjects, policy, users, students, faculty, assignments and TG
authority, plus empty workflow rows (`DATA_PENDING` / `NOT_STARTED`). It does **not** invent attendance,
MST, assignment or dues values.

### Real-data E2E gate (staging only)

```bash
npm run db:reset -- --confirm=RESET-DEMO-DATA
npm run db:onboard -- --file backups/validation/master-data.xlsx --password "Onboard#2026!"
# start the app, then:
node --import tsx server/tests/productionE2E.ts
```

This 42-check suite drives the real HTTP API with real `.xlsx` uploads and is destructive. It is a
pre-go-live rehearsal against the validation fixture, never a production check.


## 4. Reverse Proxy (nginx example)

```nginx
server {
    listen 443 ssl http2;
    server_name dues.college.edu;

    ssl_certificate     /etc/letsencrypt/live/dues.college.edu/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/dues.college.edu/privkey.pem;

    client_max_body_size 30m;

    gzip on;
    gzip_types text/plain text/css application/json application/javascript image/svg+xml;

    location / {
        proxy_pass         http://127.0.0.1:5000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;   # Excel apply can take several seconds
    }
}
```

Set `TRUST_PROXY=1` for this single-hop setup. Increase it only when another trusted proxy is added.

### systemd unit (example)

```ini
[Unit]
Description=No Dues & Academic Clearance API
After=network-online.target

[Service]
Type=simple
User=nodeapp
WorkingDirectory=/opt/no-dues
EnvironmentFile=/etc/no-dues.env
ExecStart=/usr/bin/node dist-server/index.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Run from the project root: `/api/health` and the SPA both depend on `process.cwd()` (env loading, `dist/`,
`server/db/migrations`).

## 5. Verification After Deploy

```bash
# Readiness: 200 + {"db":true}; returns 503 when the database is down
curl -fsS https://dues.college.edu/api/health

# SPA shell must be uncached
curl -sI https://dues.college.edu/ | grep -i cache-control   # no-store

# Unknown API path must be JSON, not the SPA
curl -s https://dues.college.edu/api/not-real                # {"error":"...","code":"NOT_FOUND"}

# Unauthenticated admin call must be 401 JSON
curl -s -o /dev/null -w '%{http_code}\n' https://dues.college.edu/api/admin/overview

# Full local production gate (build both artifacts + runtime smoke)
npm run test:deploy
```

`npm run test:deploy` proves the env validator, SPA fallback, asset caching, API JSON contract, security headers,
path-traversal protection and the compiled `dist-server/index.js` entrypoint.

## 6. Operations

- **Logs:** structured JSON lines on stdout/stderr. Collect via journald/CloudWatch/Datadog. Every request has
  `X-Request-Id` and 5xx logs include the same id.
- **Monitoring:** alert on `/api/health` non-200, 5xx rate, process restarts, DB pool errors and disk usage.
  Health is a readiness probe with a live `SELECT 1`, not a static 200.
- **Scaling:** the API is stateless (JWT), but rate-limit counters are in-process. Multiple instances require a
  shared limiter store; until then deploy one instance. Each instance opens up to 20 DB connections.
- **Excel imports:** serialized per target with `pg_advisory_xact_lock`; apply time grows with workbook size
  (160 rows ≈ 7 s in the Phase 12 measurement). Keep proxy timeouts ≥120 s.
- **Audit:** `audit_logs` is append-only via database triggers. Never disable the triggers or attempt to delete
  rows. Audited imports cannot be deleted either; plan retention/archival outside the app.
- **Notifications:** in-app only. Broadcasts are real rows; there is no email/push delivery.
- **Sessions:** JWT TTL is 7 days; rotating `JWT_SECRET` invalidates all sessions immediately.

## 7. Backup & Restore

1. Enable Supabase **daily backups / PITR** for the production project and record the retention window.
2. Run `npm run db:backup` before any destructive maintenance. It writes one NDJSON file per public table
   plus `manifest.json` under `backups/ndms-<UTC timestamp>/` using the application's own connection string.
   Restore is deliberately manual: review the files, then load them into an empty migrated database.
3. Test a restore into a staging project at least quarterly.
4. The private `excel-workbooks` bucket has no database PITR. Back it up separately if the original workbooks
   are required for audit/re-preview; database rows alone cannot reconstruct uploaded files.
5. Never restore a database snapshot without also considering the append-only audit ledger and the matching
   storage objects.
6. Document the exact restore procedure, RPO and RTO for the institution.

## 8. Rollback

- Deploy release directories and switch a symlink atomically; keep at least the previous two releases.
- Code rollback is safe while migrations are additive (001–008 are additive). If a new migration is destructive,
  roll forward with a corrective migration or restore PITR — there are no down-migrations.
- Roll back the client and server together: `dist/` and `dist-server/` are versioned artifacts of the same commit.
- If a secret is exposed, rotate `JWT_SECRET` (forces re-login) and the Supabase service-role key.

## 9. Security Checklist

- [ ] HTTPS everywhere; HTTP redirects to HTTPS.
- [ ] `JWT_SECRET` ≥32 random characters, unique per environment.
- [ ] Service-role key only in server env; never in frontend bundles, logs or screenshots.
- [ ] `server/.env` mode `600`, owned by the service user.
- [ ] Supabase network restrictions/firewall where available.
- [ ] `CLIENT_ORIGIN` lists only real HTTPS origins (or unset for same-origin).
- [ ] `TRUST_PROXY` matches the actual proxy chain.
- [ ] Seeded demo data absent; real master data loaded via `db:onboard`.
- [ ] Temporary onboarding passwords rotated; `must_change_password` honored.
- [ ] Backups and restore procedure verified.
- [ ] `/api/health` monitored; log shipping enabled.
- [ ] Dependency audit reviewed before each release (`npm audit`).

## 10. Go-Live Blockers & Known Limitations

| Item | Status / action |
|---|---|
| Master-data onboarding UI | **CLI only.** `db:onboard` must run from a trusted operator host on an empty database. |
| Self-service reset email | **Not implemented.** Production never returns the token. Use the HOD admin reset flow until transactional email is added. |
| Browser E2E | Not automated. API/DB/build/runtime suites are green; rendered-page automation is outstanding. |
| Certificate issuance | Not implemented. Workflow ends at HOD approval/form forwarding; no PDF certificate. |
| JWT storage | Bearer token in `localStorage`. httpOnly-cookie migration is a documented hardening item. |
| Rate limiting | Per process; only failed auth attempts count. Single instance until a shared store is configured. |
| Background jobs | Excel apply and eligibility recalculation run inline; no queue/worker. |
| Notifications | In-app inbox only; no email/SMS/push. |
| Settings UI | Settings API is validated and tested; the Admin Overview displays settings read-only. |
| Load evidence | Phase 12 is sequential single-client latency at 151/310 students, not concurrent throughput. |
| Test residue | Load/QA suites leave audited imports by design because the audit ledger is append-only. |
| Admin role | There is no separate ADMIN role; HOD is the most privileged role. |
