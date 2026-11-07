# PHASE 3 REPORT — Excel Synchronization Engine

Date: 2026-11-07 · Status: COMPLETE · Tests: **22/22 passed** · 76-row sync: **~2.3 s** (budget 15 s)

## 1. What Was Implemented

### Backend — `server/services/excelEngine/`
| Module | Capability |
|---|---|
| `dictionary.ts` | Canonical faculty/TG field dictionary, header normalization, alias matching, assignment expansion `A1..A20`, typed coercion (number/percent/boolean/text) |
| `inspector.ts` | Sheet enumeration, header-row detection (density scoring), column proposals, blank/decorative-row handling, in-sheet duplicate enrollment detection, best-sheet selection, SHA-256 file hash |
| `changeDetector.ts` | Field-level diff against live Postgres state; outcomes `APPLIED / UNCHANGED / INVALID / CONFLICT / NEW_RECORD`; reports students absent from workbook without deleting anything; protects manual/admin edits (`source_import_id IS NULL AND updated_by IS NOT NULL`) |
| `applier.ts` | Transactional, **set-based** apply (single `unnest(...)` upsert per field class + one batched change-ledger insert), transaction-scoped advisory lock per subject/TG, staleness marking of `VERIFIED/FORWARDED` clearances, audit record, post-commit eligibility recalculation |
| `server/services/eligibilityEngine.ts` | Real Postgres eligibility evaluation (attendance / MST / assignments policy) used after import |

### Backend — routes & workflow
| Endpoint | Behavior |
|---|---|
| `GET /api/faculty/my-assignments` | Real subject×section assignments (HOD sees all; faculty sees own), live student counts + policy thresholds |
| `POST /api/excel/faculty/upload` | Multipart `.xlsx`/`.xls` upload → Supabase Storage `excel-workbooks` → inspection → mapping resolution → import row (`AWAITING_MAPPING` or `AWAITING_CONFIRM`); exact re-upload is an HTTP 200 no-op |
| `POST /api/excel/tg/upload` | TG scope; TG-owned fields only; restricted to assigned students |
| `POST /api/excel/imports/:id/mapping` | Confirms unknown columns or explicit `IGNORE`; persisted per (scope, target, header signature, source header) for robotic reuse |
| `GET /api/excel/imports/:id/preview` | Dry-run plan (counts, first 100 rows, absent-student list); blocked while mapping is incomplete |
| `POST /api/excel/imports/:id/apply` | Revalidates and applies; rejects double-apply (`ALREADY_APPLIED`), marks `FAILED` with error detail on failure |
| `GET /api/excel/imports[/:id]` | Import history + per-field change ledger with enrollment joins |

Guards: faculty must own the subject×section; TG uploads cannot touch subject fields or non-assigned students; student tokens rejected on the Excel namespace.

### Frontend
- `src/pages/faculty/ExcelSyncPage.tsx` — real Excel Sync workspace wired to the endpoints above:
  assignment selector with live counts → workbook upload → unknown-column mapping modal (field or **Ignore**) → preview with counts/absent students/field-level diffs → apply → import history.
- Nav entries for HOD and FACULTY (`Excel Sync`), routes `/hod/excel` and `/faculty/excel`.
- No fabricated numbers: every value rendered comes from an API response.

## 2. Database Changes
- **Migration `004_excel_engine.sql`** (applied): `excel_imports.selected_sheet_index`, `excel_imports.header_signature`, dedupe index on `(file_hash, scope, subject_id, tg_id)`, uploader history index.
- Uses existing Phase-1 tables: `excel_imports`, `excel_import_sheets`, `excel_column_mappings`, `excel_import_changes`, `mst_records`, `assignment_records`, `student_subject_records`, `tg_student_records`, `subject_clearances`, `approval_actions`, `audit_logs`.

## 3. Tests Run (actual results)
Command: `npm run test:excel` → **22/22 passed**.

Coverage:
1. Standard faculty workbook syncs; values stored.
2. Byte-identical re-upload is a duplicate/no-op.
3. Changed-values upload updates only changed fields.
4. Unknown columns gate the import (`AWAITING_MAPPING`); preview blocked until mapping.
5. Saved mapping is reused for the same workbook shape (`mappingReused=true`).
6. Duplicate enrollment rows: first wins, later rows invalid.
7. Unknown student in workbook → invalid, never auto-created.
8. Invalid marks → field-level `INVALID`, no write.
9. Students absent from workbook are reported, never deleted.
10. Multi-sheet workbook → best usable sheet auto-selected.
11. Blank/decorative rows ignored.
12. TG workbook syncs TG-owned fields only (`COALESCE` prevents null-overwrite).
13. TG rows for non-assigned students → INVALID.
14. Data change marks previously verified clearance stale (`STALE_MARKED` in `approval_actions`).
15. History + detail expose import + change ledger.
16. Double-apply rejected.
17. Concurrent imports for different subjects complete safely.
18. Faculty cannot upload for a subject they do not teach.
19. Student token rejected on the Excel namespace.
20. Section-wide ~100-row sync within budget (76-row fixture: **2,347 ms**).

Bugs found and fixed while making the suite green (all real):
- `touchedStudents` scope error broke post-commit eligibility recalculation.
- Batched statements passed an unreferenced `$1` → Postgres `could not determine data type of parameter $1`.
- Advisory locks originally session-scoped on pooled clients (leak/deadlock risk) → `pg_advisory_xact_lock` inside the transaction.
- TG upsert nulls overwrote existing values → `COALESCE(EXCLUDED.x, tgt.x)`.
- Integer-division bug in attendance percentage → `::numeric` before division.
- INVALID/CONFLICT outcomes double-counted → field-level counting only.
- `IGNORE` decisions re-triggered mapping → persisted and skipped during harvest.
- Alias `/^total/` matched “Totally Unknown KPI” → tightened to `/^total\b/`.

## 4. Known Limitations (documented, not hidden)
| Item | Note |
|---|---|
| Real workbooks | Suite uses generated workbooks covering the documented header dialect; real college files may need new aliases or mapping decisions (engine re-prompts safely rather than guessing). |
| Mapping reuse signature | Ordered header signature; adding/removing/reordering columns re-prompts mapping (fail-closed). |
| Post-commit eligibility | Recalculation runs after commit in chunks; a process crash between commit and recalculation leaves it to the next import/report run (no job queue yet — Phase 11 concern). |
| Storage dependency | Supabase Storage bucket `excel-workbooks` required; no local-disk fallback. |
| `.xls` (legacy binary) | Accepted by upload filter but only `.xlsx/.xlsm` exercised in tests. |
| Frontend E2E | UI compiled and wired to real APIs; browser E2E automation arrives with Phase 12 QA. |

## 5. Next Phase Dependency
Phase 4 (Faculty workspace) consumes: assignment lookup, preview/apply engine, change ledger, eligibility recalculation, real import history. TG panel (Phase 5) reuses the same engine with `TG_OVERALL` scope; HOD panel (Phase 6) reads the ledger/staleness data produced here.
