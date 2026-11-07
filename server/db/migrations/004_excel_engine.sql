-- 004_excel_engine.sql — import-engine bookkeeping columns that Phase 3 needs.
ALTER TABLE excel_imports ADD COLUMN IF NOT EXISTS selected_sheet_index INT;
ALTER TABLE excel_imports ADD COLUMN IF NOT EXISTS header_signature TEXT;

CREATE INDEX IF NOT EXISTS idx_imports_dedup ON excel_imports (file_hash, scope, subject_id, tg_id);
CREATE INDEX IF NOT EXISTS idx_imports_uploaded_by ON excel_imports (uploaded_by, created_at DESC);
