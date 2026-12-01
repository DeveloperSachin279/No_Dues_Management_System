<div align="center">

# No Dues & Academic Clearance Management System

**Centralized Digital Academic Sign-Off, Bidirectional Google Sheets Sync & Audited Clearance ERP**  
*Department of CSE — Artificial Intelligence & Data Science · Sagar Institute of Science & Technology (SISTec)*

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](tsconfig.json)
[![React](https://img.shields.io/badge/React-18.3-61DAFB?style=for-the-badge&logo=react&logoColor=black)](package.json)
[![Express](https://img.shields.io/badge/Express-4.21-000000?style=for-the-badge&logo=express&logoColor=white)](server/index.ts)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Supabase-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)](server/db/db.ts)
[![Google Sheets Sync](https://img.shields.io/badge/Google_Sheets-Live_Sync-0F9D58?style=for-the-badge&logo=googlesheets&logoColor=white)](server/services/googleSheetsSync.ts)

[**Live Screenshots**](#live-application-screenshots) · [**Clearance Workflow**](#end-to-end-clearance-workflow) · [**Navigation Architecture**](#navigation--role-architecture) · [**Architecture**](ARCHITECTURE.md)

</div>

---

## Why This Project Exists

Before semester examinations, traditional **No-Dues Clearance** relies on physical paper slips, repeated queues outside faculty cabins, and disconnected spreadsheets for attendance, mid-semester marks, assignments, lab files, and fees.

The **No Dues & Academic Clearance Management System** replaces that manual process with an end-to-end, role-scoped web ERP backed by PostgreSQL (Supabase), **bidirectional Google Sheets synchronization**, automated eligibility checks, and an immutable audit ledger.

### Core Highlights
- **3-Tier Institutional Approval Chain:** Sequential gate progression across **Subject Faculty -> Teacher Guardian (TG) -> HOD -> Student** (`5th & 7th Semester` cohorts).
- **Live Bidirectional Google Sheets Sync:**
  - Pulls live academic tabs (Sem 5 subject tabs & Sem 7 interconnected master sheets) into PostgreSQL and recalculates eligibility automatically.
  - **Live Write-Back from UI to Google Sheets:**
    - TG toggling **No Dues Form Submitted (`Mark Yes` / `No`)** writes `"Yes"` / `"No"` directly to the student's live Google Sheet cell (Sem 5 `final` tab / Sem 7 `Hod Ma'am sheet`).
    - HOD issuing **Final Approval** writes `"Approved"` directly into the `HOD Approvals` Google Sheet column.
- **Daily Automated Sync (`node-cron`):** Scheduled daily synchronization at **5:00 PM IST (`0 17 * * *`)**.
- **Hardened Security Layer:** Helmet CSP & frameguard headers, zero API proxy caching (`no-store`), bot/scanner probe defense with automatic IP banning, tiered rate limiting, bcrypt password hashing, JWT verification with `60s` bounded identity cache, and audit trails.

---

## Live Application Screenshots

### 1. Editorial Entry Portal & System Overview (`/login`)
Unified authentication gateway displaying institutional clearance gates, academic metrics, and role-scoped login.

![SISTec No-Dues Login Portal](.github/screenshots/login-portal.png)

---

### 2. Subject Faculty Workspace (`/faculty` & `/faculty/subjects/:id/:sec`)
Individual subject faculties review assigned sections, inspect MST 1 & MST 2 scaled marks, attendance percentages, assignments (`A1–A5`), and lab records, and forward eligible students to TG.

![Faculty Overview Workspace](.github/screenshots/faculty-overview.png)
![Faculty Subject Clearance Roster](.github/screenshots/faculty-subject.png)

---

### 3. Teacher Guardian Command Center (`/tg` & `/tg/sem7`)
Teacher Guardians review consolidated student readiness across Fee (`Nil`), PUA / RGPV Assessment, Total Attendance, and No-Dues Form submission (`Mark Yes` writes live to Google Sheets) before forwarding to HOD.

![7th Semester TG Command Center](.github/screenshots/tg-sem7-portal.png)

---

### 4. HOD Executive Dashboard (`/hod`)
Department-wide real-time metrics, semester/section filters, clearance funnel analytics, final approval controls (with live Google Sheet `"Approved"` write-back), CSV reports, audit logs, and user administration.

![HOD Executive Dashboard](.github/screenshots/hod-dashboard.png)

---

### 5. Student Clearance & Record Portal (`/student`)
Self-scoped student tracker showing stage-by-stage verification status (`Faculty -> TG -> HOD`), zero fee dues, and subject-level marks breakdown.

![Student Clearance Portal](.github/screenshots/student-portal.png)

---

## End-to-End Clearance Workflow

```mermaid
flowchart LR
    S["Academic Data Source\n(Google Sheets / Excel)"] -->|"Service Account Sync\n& Daily 5:00 PM Cron"| DB[("PostgreSQL\nSupabase DB")]
    DB --> F["1. Subject Faculty\nVerify MST (>=7/20), Att (>=75%),\nAssignments A1-A5 & Labs"]
    F -->|"Verify & Forward"| T["2. Teacher Guardian (TG)\nCheck Fee (Nil), PUA & Click 'Mark Yes'"]
    T -->|"Live Write-Back: 'Yes'/'No'"| S
    T -->|"Forward to HOD"| H["3. Head of Department (HOD)\nExecutive Review & Final Approve"]
    H -->|"Live Write-Back: 'Approved'"| S
    H -->|"Clearance Granted"| ST["4. Student Portal\nLive Clearance Status & Record"]
```

---

## Navigation & Role Architecture

```mermaid
flowchart TD
    L["/login (LoginPage)"] -->|"Authenticated JWT"| R["/ (RequireAuth + AppShell)"]
    R -->|"Sign out"| L

    R -->|"Role: HOD"| H1["/hod (Department Overview)"]
    H1 --> H2["/hod/students"]
    H1 --> H3["/hod/reports"]
    H3 --> H4["/hod/audit"]
    H1 --> H5["/hod/excel"]
    H1 --> H6["/hod/admin"]

    R -->|"Role: FACULTY"| F1["/faculty (Faculty Overview)"]
    F1 -->|"Subject Card"| F2["/faculty/subjects/:subjectId/:sectionId"]
    F1 --> F3["/faculty/excel"]

    R -->|"Role: TG (Sem 5)"| T1["/tg (TG Overview)"]
    T1 --> T2["/tg/students"]
    T1 --> T4["/tg/excel"]
    R -->|"Role: TG (Sem 7)"| T3["/tg/sem7 (7th Sem TG Portal)"]
    T3 --> T4

    R -->|"Role: STUDENT"| S1["/student (My Clearance)"]
    R -->|"Header Bell / Sidebar"| N1["/notifications (Notifications)"]
```

### Role-Based Access Summary

| Role | Workspace Scope | Key Capabilities |
|---|---|---|
| **HOD** | `/hod/*` | Department overview charts, semester filters, final student approvals (`"Approved"` Google Sheet write-back), CSV reports, immutable audit trail, Google Sheets/Excel sync, faculty/TG administration |
| **FACULTY** | `/faculty/*` | Assigned subject & section cards, MST I/II breakdown, attendance register, assignments (`A1–A5`), lab assessments, eligibility recalculation, forward to TG |
| **TG** | `/tg`, `/tg/students`, `/tg/sem7`, `/tg/excel` | Unified Sem 5 & Sem 7 review queues, fee cleared toggle, **`Mark Yes` / `No`** form toggle (live Google Sheet write-back), case forwarding to HOD |
| **STUDENT** | `/student` | Live 3-stage pipeline tracker (`Faculty -> TG -> HOD`), fee/attendance summary, subject-by-subject breakdown, notifications |

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React `18.3`, TypeScript `5.7`, Vite `6.1`, React Router DOM `7`, Tailwind CSS `3.4`, Recharts `2.15`, Lucide Icons |
| **Backend** | Node.js `>=22`, Express `4.21`, TypeScript, Zod `4.6`, `node-cron` `4.6`, `multer` |
| **Database & Sync** | Supabase PostgreSQL (`pg`), Google Sheets API v4 (Service Account RS256 OAuth2), SheetJS (`xlsx` `0.18.5`) |
| **Security** | `helmet` `8.3` (CSP, HSTS/frameguard), `express-rate-limit` `8.7`, `bcryptjs`, `jsonwebtoken`, bounded TTL caches, scanner probe defense |

---

## Security & Hardening Architecture

Implemented directly in [`server/index.ts`](server/index.ts) and [`server/middleware/auth.ts`](server/middleware/auth.ts):

1. **HTTP Security Headers (`Helmet`):** Enforces Content Security Policy (`frame-ancestors 'none'`, `object-src 'none'`), `X-Frame-Options: DENY`, strict referrer policy, and removes `X-Powered-By`.
2. **Zero Sensitive API Caching:** Every `/api/*` response sets `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, and `Vary: Authorization`.
3. **Bot & Scanner Defense (`securityMonitor`):** Blocks `TRACE`/`TRACK`, null-byte/oversized URLs, and common scanner probe paths, automatically throttling/banning offending IPs.
4. **Tiered Rate Limiting (`express-rate-limit`):**
   - **Global `/api`:** `350 req/min` (hardened mode)
   - **Authentication `/api/auth`:** `20 failed attempts / 15 min` + per-account brute-force lockout
   - **Clearance & Admin Writes:** `120 req/min`
   - **Excel / Google Sync Operations:** `20 writes / 5 min`
5. **Stateless + Cache-Verified RBAC:** Per-request JWT verification backed by a `60s` bounded TTL identity cache and immediate JTI revocation lists; token carries identity only while roles are enforced from PostgreSQL.

---

## Project Structure

```text
├── server/
│   ├── index.ts                 # Express server, Helmet, rate limiters, security monitor, SPA host
│   ├── config/                  # Environment loading & production startup validation
│   ├── middleware/
│   │   └── auth.ts              # JWT auth, 60s bounded TTL identity cache, role guards
│   ├── routes/                  # auth, faculty, tg, hod, student, clearance, reports, audit,
│   │                            # notifications, admin, excel
│   ├── services/
│   │   ├── googleSheetsSync.ts  # Bidirectional Google Sheets sync + Yes/Approved write-back
│   │   ├── cronService.ts       # Automated daily 5:00 PM IST sync scheduler
│   │   ├── eligibilityEngine.ts # Subject & cohort eligibility evaluator
│   │   ├── excelEngine/         # SheetJS workbook inspection, mapping & apply pipeline
│   │   ├── auditService.ts      # Immutable decision & login audit ledger
│   │   └── securityMonitor.ts   # Bot/scanner detection & request telemetry
│   ├── db/                      # Postgres adapter, migrations, backup/reset/onboard scripts
│   └── tests/                   # Integration, QA, security, load, perf & deployment suites
├── src/
│   ├── App.tsx                  # Lazy-loaded routes & RequireAuth role router
│   ├── api/client.ts            # Typed fetch client + Bearer token management
│   ├── context/AuthContext.tsx  # Auth state hydration
│   ├── components/              # AppShell sidebar/topbar, NotificationBell, badges, charts
│   └── pages/                   # Login, HOD, Faculty, TG (Sem 5 & Sem 7), Student, Admin
└── ARCHITECTURE.md              # Detailed technical system architecture
```

---

## Setup & Running Locally

### Prerequisites
- **Node.js 22+** & npm
- A **Supabase PostgreSQL** project (`DATABASE_URL` or `SUPABASE_URL` + `SUPABASE_DB_PASSWORD`)
- Configured `server/.env` (based on `server/.env.example`)

### Development Mode
```bash
npm ci
npm run db:migrate          # Apply SQL migrations in order
npm run dev                 # Starts Express API (:5000) + Vite Dev Server (:5173)
```
Open `http://localhost:5173` (Vite proxies `/api` requests to `:5000`).

### Production Build & Start
```bash
npm run build               # Builds Vite frontend (dist/) & compiles TypeScript server (dist-server/)
```
On Windows PowerShell:
```powershell
$env:SERVE_STATIC='1'; $env:NODE_ENV='production'; node dist-server/index.js
```
On Linux/macOS:
```bash
NODE_ENV=production npm start
```
Verify readiness via `GET /api/health` (`200 OK` when DB is reachable, `503` otherwise).

### Institutional Onboarding (Production Data)
```bash
npm run db:backup
npm run db:reset -- --confirm=RESET-DEMO-DATA
npm run db:onboard:template
npm run db:onboard -- --file docs/templates/master-data-template.xlsx --password "ChangeMe#2026" --dry-run
npm run db:onboard -- --file docs/templates/master-data-template.xlsx --password "ChangeMe#2026"
```

---

## Testing & Verification Scripts

> **Note:** Integration tests execute against the configured database and expect demo seed state — do **not** run destructive test suites against live institutional production data.

| Command | Purpose |
|---|---|
| `npx tsc --noEmit` | Full TypeScript static typecheck across frontend & backend |
| `npm run build` | Production build verification (`dist/` + `dist-server/`) |
| `npm test` | Full backend integration test suite (auth, excel, roles, clearance, admin, concurrency, QA, security) |
| `npm run test:qa` | Excel engine mapping & edge-case scenario suite |
| `npm run test:security` | Role-abuse & authorization boundary suite |
| `npm run test:deploy` | Builds client + server and runs production runtime checks |

---

## Architecture Documentation

- **System Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)
