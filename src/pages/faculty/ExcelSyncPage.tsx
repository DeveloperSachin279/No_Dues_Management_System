import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowRight, CheckCircle2, Clock, FileSpreadsheet, History,
  Loader2, RefreshCw, ShieldCheck, UploadCloud, XCircle, Link2, ExternalLink, Sparkles,
} from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

/* ============================================================================
 * Excel Sync — the primary Faculty/TG data-entry workflow.
 * Faculty mode: subject-scoped academic workbook (assignment selector).
 * TG mode: TG-owned overall workbook (dues / ERP attendance / remarks).
 * Real endpoints only:
 *   GET  /api/faculty/my-assignments
 *   POST /api/excel/faculty/upload | /api/excel/tg/upload  (multipart)
 *   POST /api/excel/imports/:id/mapping
 *   GET  /api/excel/imports/:id/preview
 *   POST /api/excel/imports/:id/apply
 *   GET  /api/excel/imports
 * No fabricated rows, metrics or statuses.
 * ========================================================================== */

export type ExcelSyncMode = 'faculty' | 'tg';

interface ExcelSyncPageProps {
  mode?: ExcelSyncMode;
}

interface Assignment {
  assignment_id: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  credits: number;
  section_id: string;
  section_name: string;
  session_name: string;
  semester_name: string;
  student_count: number | string;
  min_attendance_pct?: number | null;
  min_mst_marks?: number | null;
  required_assignments?: number | null;
  max_mst_marks?: number | null;
}

interface ProposedColumn {
  columnIndex: number;
  rawHeader: string;
  field: string | null;
  matchedBy: 'alias' | 'manual';
}

interface SheetInfo {
  index: number;
  name: string;
  proposed: ProposedColumn[];
  stats: {
    dataRows: number;
    blankRows: number;
    mappedColumns: number;
    unmappedColumns: number;
    hasEnrollmentColumn: boolean;
  };
  unknownColumns: Array<{ rawHeader: string; suggest: string | null }>;
}

interface UploadResponse {
  duplicate?: boolean;
  message?: string;
  importId: string;
  sheets?: SheetInfo[];
  selectedSheetIndex?: number;
  autoMapping?: Record<string, string>;
  unresolved?: string[];
  mappingReused?: boolean;
  status?: string;
  allowedFields?: string[];
}

interface PreviewField {
  field: string;
  oldValue: unknown;
  newValue: unknown;
  outcome: string;
  detail?: string;
}

interface PreviewRow {
  rowNumber: number;
  enrollment: string;
  studentId: string | null;
  rowOutcome: string;
  fields: PreviewField[];
}

interface PreviewResponse {
  importId: string;
  counts: {
    new: number;
    changed: number;
    unchanged: number;
    invalid: number;
    conflict: number;
    missingFromWorkbook: number;
  };
  missingEnrollmentsLimited: string[];
  rows: PreviewRow[];
  totalRows: number;
  status: string;
}

interface ApplyResponse {
  importId: string;
  status: string;
  counts: {
    changed: number;
    unchanged: number;
    invalid: number;
    conflict: number;
    missing: number;
  };
  changedRowsLogged: number;
  staleRecords: number;
}

interface HistoryItem {
  id: string;
  scope: string;
  subject_code: string | null;
  subject_name: string | null;
  section_name: string | null;
  original_filename: string;
  status: string;
  rows_total: number | null;
  rows_changed: number | null;
  rows_unchanged: number | null;
  rows_invalid: number | null;
  rows_conflict: number | null;
  created_at: string;
  completed_at: string | null;
}

const FIELD_LABELS: Record<string, string> = {
  enrollment_number: 'Enrollment Number',
  student_name: 'Student Name (informational)',
  MST1: 'MST 1 Marks',
  MST2: 'MST 2 Marks',
  attendance_total: 'Subject Attendance — Total Held',
  attendance_present: 'Subject Attendance — Present',
  attendance_pct: 'Subject Attendance %',
  erp_attendance_total: 'ERP Overall Attendance — Total Held',
  erp_attendance_present: 'ERP Overall Attendance — Present',
  erp_attendance_pct: 'ERP Overall Attendance %',
  fees_cleared: 'Fees Cleared',
  library_dues: 'Library Dues',
  hostel_dues: 'Hostel Dues',
  transport_dues: 'Transport Dues',
  other_dues: 'Other Dues',
  tg_remarks: 'TG Remarks',
};

function fieldLabel(field: string): string {
  if (/^A\d+$/.test(field)) return `Assignment ${field.slice(1)}`;
  return FIELD_LABELS[field] ?? field;
}

function statusStyle(status: string): string {
  switch (status) {
    case 'COMPLETED': return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'AWAITING_MAPPING': return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'AWAITING_CONFIRM': return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'FAILED': return 'bg-rose-50 text-rose-700 border-rose-200';
    default: return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

function fmtDate(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}

const CountTile: React.FC<{ label: string; value: number; tone?: string }> = ({ label, value, tone }) => (
  <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-3">
    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
    <div className={`text-xl font-semibold mt-0.5 ${tone ?? 'text-slate-900'}`}>{value}</div>
  </div>
);

export const ExcelSyncPage: React.FC<ExcelSyncPageProps> = ({ mode = 'faculty' }) => {
  const isTg = mode === 'tg';
  const { user } = useAuth();
  const location = useLocation();
  const isHodExcel = !isTg && !!user?.roles.includes('HOD') && location.pathname.startsWith('/hod');
  const isSem7Tg = isTg && user?.id === 'dbae1865-367c-49ab-a684-10c31d40965a';
  const allowedSems: Array<5 | 7> = useMemo(
    () => (isHodExcel ? [5, 7] : isSem7Tg ? [7] : [5]),
    [isHodExcel, isSem7Tg]
  );

  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [loadingAssignments, setLoadingAssignments] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const [uploading, setUploading] = useState(false);
  const [mappingSaving, setMappingSaving] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [active, setActive] = useState<UploadResponse | null>(null);
  const [decisions, setDecisions] = useState<Record<number, string>>({});
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [applied, setApplied] = useState<ApplyResponse | null>(null);

  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Google Sheets Live Sync State
  const [syncSem, setSyncSem] = useState<5 | 7>(allowedSems[0]);
  useEffect(() => {
    if (!allowedSems.includes(syncSem)) {
      setSyncSem(allowedSems[0]);
    }
  }, [allowedSems, syncSem]);
  const [googleUrl5, setGoogleUrl5] = useState(
    'https://docs.google.com/spreadsheets/d/1caRN5XFDOUKmhOmimzwxs2Ig62Q9mMlBTKporKit0Ys/edit?gid=1267330574#gid=1267330574'
  );
  const [googleUrl7, setGoogleUrl7] = useState(
    'https://docs.google.com/spreadsheets/d/1hmxyvHtqzxV8yT4nKv72Jdr0YkMpy_2LBHUaM7p3OFU/edit?gid=1267330574#gid=1267330574'
  );
  const googleUrl = syncSem === 7 ? googleUrl7 : googleUrl5;
  const setGoogleUrl = (val: string) => {
    if (syncSem === 7) setGoogleUrl7(val);
    else setGoogleUrl5(val);
  };
  const [googleSyncing, setGoogleSyncing] = useState(false);
  const [googleOutcome, setGoogleOutcome] = useState<any>(null);
  const [googleSyncState, setGoogleSyncState] = useState<any>(null);
  const [editingUrl, setEditingUrl] = useState(false);

  const fetchGoogleStatus = useCallback(async () => {
    try {
      const data = await api.get<{ state: any }>('/api/excel/google-sync/status');
      if (data?.state) {
        setGoogleSyncState(data.state);
        if (data.state.url) setGoogleUrl5(data.state.url);
        if (data.state.sem7Url) setGoogleUrl7(data.state.sem7Url);
      }
    } catch { /* ignore */ }
  }, []);

  const handleGoogleSync = async () => {
    setGoogleSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const outcome = await api.post<any>('/api/excel/google-sync', { url: googleUrl });
      setGoogleOutcome(outcome);
      setNotice(`✓ Live Google Sheet Synced! ${outcome.studentsUpdated} students updated across ${outcome.sheetsProcessed} subjects without uploading files.`);
      await Promise.all([loadAssignments(), loadHistory(), fetchGoogleStatus()]);
    } catch (err: any) {
      setError(err?.message || 'Google Sheets sync failed. Make sure sheet sharing is set to "Anyone with the link can view".');
    } finally {
      setGoogleSyncing(false);
    }
  };

  const selected = useMemo(
    () => assignments.find((a) => a.assignment_id === selectedId) ?? null,
    [assignments, selectedId]
  );

  const activeSheet = useMemo(() => {
    if (!active?.sheets) return null;
    return active.sheets.find((s) => s.index === active.selectedSheetIndex) ?? active.sheets[0] ?? null;
  }, [active]);

  const unknownColumns = useMemo(() => {
    if (!activeSheet) return [] as ProposedColumn[];
    return activeSheet.proposed.filter((p) => p.rawHeader.trim() !== '' && p.field === null);
  }, [activeSheet]);

  const resetFlow = () => {
    setActive(null);
    setPreview(null);
    setApplied(null);
    setDecisions({});
    setFile(null);
    if (fileInput.current) fileInput.current.value = '';
  };

  const loadAssignments = useCallback(async () => {
    if (isTg) { setLoadingAssignments(false); return; }
    setLoadingAssignments(true);
    try {
      const data = await api.get<{ assignments: Assignment[] }>('/api/faculty/my-assignments');
      setAssignments(data.assignments ?? []);
      setSelectedId((current) => current || data.assignments?.[0]?.assignment_id || '');
    } catch (err: any) {
      setError(err?.message || 'Could not load your subject assignments.');
    } finally {
      setLoadingAssignments(false);
    }
  }, [isTg]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const scope = isTg ? 'TG_OVERALL' : 'FACULTY_SUBJECT';
      const data = await api.get<{ imports: HistoryItem[] }>(`/api/excel/imports?scope=${scope}&limit=20`);
      setHistory(data.imports ?? []);
    } catch (err: any) {
      setError((prev) => prev ?? err?.message ?? 'Could not load import history.');
    } finally {
      setHistoryLoading(false);
    }
  }, [isTg]);

  useEffect(() => { void loadAssignments(); }, [loadAssignments]);
  useEffect(() => { void loadHistory(); }, [loadHistory]);
  useEffect(() => { void fetchGoogleStatus(); }, [fetchGoogleStatus]);

  const upload = async () => {
    if (!file || (!isTg && !selected)) {
      setError(isTg
        ? 'Choose an .xlsx workbook first.'
        : 'Choose a subject/section assignment and an .xlsx workbook first.');
      return;
    }
    setUploading(true);
    setError(null);
    setNotice(null);
    setPreview(null);
    setApplied(null);
    try {
      const form = new FormData();
      form.append('file', file);
      if (!isTg && selected) {
        form.append('subjectId', selected.subject_id);
        form.append('sectionId', selected.section_id);
      }
      const res = await fetch(isTg ? '/api/excel/tg/upload' : '/api/excel/faculty/upload', {
        method: 'POST',
        credentials: 'same-origin',
        body: form,
      });
      const data = (await res.json().catch(() => null)) as any;
      if (!res.ok) throw new Error(data?.error || `Upload failed (${res.status})`);
      if (data.duplicate) {
        setActive(null);
        setNotice(data.message || 'This exact file was already synchronized.');
        await loadHistory();
        return;
      }
      setActive(data as UploadResponse);
      setDecisions({});
      setPreview(null);
      setApplied(null);
      if (data.status === 'AWAITING_CONFIRM') {
        setNotice('Workbook parsed. No unknown columns — review the preview before applying.');
      } else {
        setNotice('Workbook parsed. Map the unrecognized columns below, then preview.');
      }
      await loadHistory();
    } catch (err: any) {
      setError(err?.message || 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const submitMapping = async () => {
    if (!active) return;
    const missing = unknownColumns.filter((c) => !decisions[c.columnIndex]);
    if (missing.length > 0) {
      setError(`Choose a field or Ignore for: ${missing.map((c) => `"${c.rawHeader}"`).join(', ')}`);
      return;
    }
    setMappingSaving(true);
    setError(null);
    try {
      const mapping: Record<number, string> = {};
      for (const col of unknownColumns) mapping[col.columnIndex] = decisions[col.columnIndex];
      await api.post(`/api/excel/imports/${active.importId}/mapping`, { mapping });
      setActive({ ...active, status: 'AWAITING_CONFIRM', unresolved: [] });
      setNotice('Column mapping saved. It will be reused automatically for this workbook shape.');
    } catch (err: any) {
      setError(err?.message || 'Could not save the column mapping.');
    } finally {
      setMappingSaving(false);
    }
  };

  const loadPreview = async () => {
    if (!active) return;
    setPreviewing(true);
    setError(null);
    setApplied(null);
    try {
      const data = await api.get<PreviewResponse>(`/api/excel/imports/${active.importId}/preview`);
      setPreview(data);
    } catch (err: any) {
      setError(err?.message || 'Could not build the change preview.');
    } finally {
      setPreviewing(false);
    }
  };

  const apply = async () => {
    if (!active) return;
    setApplying(true);
    setError(null);
    try {
      const data = await api.post<ApplyResponse>(`/api/excel/imports/${active.importId}/apply`);
      setApplied(data);
      setPreview(null);
      setActive(null);
      setFile(null);
      if (fileInput.current) fileInput.current.value = '';
      await loadHistory();
    } catch (err: any) {
      setError(err?.message || 'Apply failed.');
    } finally {
      setApplying(false);
    }
  };

  const noteworthyRows = preview
    ? preview.rows.filter((r) => r.rowOutcome !== 'UNCHANGED' || r.fields.some((f) => f.outcome !== 'UNCHANGED'))
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <FileSpreadsheet size={20} className="text-blue-600" />
            {isTg ? 'TG Excel Synchronization' : 'Excel Synchronization'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {isTg
              ? 'Upload the consolidated TG workbook (fees, ERP attendance, dues, remarks). Only TG-owned fields are synchronized; subject academic data is never touched.'
              : 'Upload the updated subject workbook. The system diffs it against the central database and synchronizes only your subject fields — nothing is deleted for students absent from the file.'}
          </p>
        </div>
        <button
          onClick={() => void Promise.all([loadAssignments(), loadHistory()])}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-lg px-3 py-2"
        >
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-4 py-3 text-xs">
          <XCircle size={16} className="mt-0.5 shrink-0" />
          <span>{error}</span>
          <button className="ml-auto text-rose-500 hover:text-rose-700" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 bg-blue-50 border border-blue-200 text-blue-900 rounded-lg px-4 py-3 text-xs">
          <ShieldCheck size={16} className="mt-0.5 shrink-0" />
          <span>{notice}</span>
          <button className="ml-auto text-blue-500 hover:text-blue-700" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}

      {/* ------------------------------------------- Google Sheets Live Sync --- */}
      <section className="bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 text-white rounded-2xl p-5 shadow-lg border border-indigo-700/50">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-indigo-800/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/20 border border-blue-400/40 flex items-center justify-center text-blue-300">
              <Link2 size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold tracking-wide">Live Google Sheets Synchronization</h2>
                <span className="inline-flex items-center gap-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-medium px-2 py-0.5 rounded-full">
                  <Sparkles size={11} /> Upload-Free Cloud Sync
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Teachers edit directly on the shared spreadsheet. All subjects, MST marks, attendance and assignments auto-sync with zero manual file uploads.
              </p>
            </div>
          </div>
          <button
            onClick={handleGoogleSync}
            disabled={googleSyncing}
            className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold rounded-xl shadow-md transition-all hover:shadow-blue-500/25 cursor-pointer"
          >
            {googleSyncing ? (
              <>
                <Loader2 size={15} className="animate-spin" />
                <span>Syncing Live Spreadsheet…</span>
              </>
            ) : (
              <>
                <RefreshCw size={15} />
                <span>Sync with Google Sheet</span>
              </>
            )}
          </button>
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {allowedSems.length > 1 ? (
              <div className="inline-flex bg-slate-800 border border-slate-700 rounded-lg p-0.5 mr-1">
                {allowedSems.map((semOpt) => (
                  <button
                    key={semOpt}
                    type="button"
                    onClick={() => { setSyncSem(semOpt); setEditingUrl(false); }}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      syncSem === semOpt ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Sem {semOpt} Sheet
                  </button>
                ))}
              </div>
            ) : (
              <span className="inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold bg-blue-600 text-white mr-1">
                Sem {syncSem} Sheet
              </span>
            )}
            <span className="text-slate-400 font-medium">Connected Sheet URL:</span>
            {!editingUrl ? (
              <div className="flex items-center gap-2 bg-slate-800/80 border border-slate-700 px-3 py-1.5 rounded-lg max-w-full">
                <span className="text-blue-300 truncate max-w-md font-mono text-[11px]">{googleUrl}</span>
                <a
                  href={googleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-slate-400 hover:text-white inline-flex items-center gap-1 text-[11px]"
                  title="Open live Google Sheet in new tab"
                >
                  <ExternalLink size={13} />
                </a>
                <button
                  type="button"
                  onClick={() => setEditingUrl(true)}
                  className="text-[11px] text-indigo-400 hover:text-indigo-300 underline ml-2"
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 flex-1 max-w-xl">
                <input
                  type="text"
                  value={googleUrl}
                  onChange={(e) => setGoogleUrl(e.target.value)}
                  placeholder="Paste Google Sheets sharing link..."
                  className="w-full text-xs bg-slate-800 border border-indigo-500/50 rounded-lg px-3 py-1.5 text-white placeholder-slate-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setEditingUrl(false)}
                  className="px-2.5 py-1 bg-indigo-600 text-white rounded text-xs hover:bg-indigo-500"
                >
                  Done
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            <div className="bg-slate-800/50 border border-slate-700/60 rounded-xl p-3">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 font-medium">Session & Semester</div>
              <div className="text-sm font-semibold text-white mt-0.5">2026-27 · Sem {syncSem}</div>
            </div>
            <div className="bg-slate-800/50 border border-slate-700/60 rounded-xl p-3">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 font-medium">Enrolled Students</div>
              <div className="text-sm font-semibold text-emerald-400 mt-0.5">
                {syncSem === 7 ? '56 Students (Sec A)' : '144 Students (Sec A & B)'}
              </div>
            </div>
            <div className="bg-slate-800/50 border border-slate-700/60 rounded-xl p-3">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 font-medium">Active Subjects</div>
              <div className="text-sm font-semibold text-white mt-0.5">
                {syncSem === 7 ? 'AD701 · AD702 · AD703 · AD706' : 'AD501 · AD502 · AD503 · AD504 · AD506 · AD508'}
              </div>
            </div>
            <div className="bg-slate-800/50 border border-slate-700/60 rounded-xl p-3">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 font-medium">TG Live Sync</div>
              <div className="text-xs text-emerald-300 mt-0.5">
                {syncSem === 7 ? 'Sheet15 + Attendance + RGPV Linked' : 'final + Attendance + Application + PUA Linked'}
              </div>
            </div>
          </div>

          {googleSyncState && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300 bg-slate-800/40 border border-slate-700/50 rounded-xl px-3 py-2">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
                  <Clock size={12} />
                  {googleSyncState.scheduler?.watcherActive
                    ? 'Auto-Watch Active (2m check + 5:00 PM IST Cron)'
                    : '5:00 PM IST Scheduler Active'}
                </span>
                <span>
                  Last Sem {syncSem} Sync:{' '}
                  <strong className="text-white">
                    {((syncSem === 7 ? googleSyncState.sem7LastSyncedAt : googleSyncState.sem5LastSyncedAt) || googleSyncState.lastSyncedAt)
                      ? new Date((syncSem === 7 ? googleSyncState.sem7LastSyncedAt : googleSyncState.sem5LastSyncedAt) || googleSyncState.lastSyncedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
                      : 'Pending'}
                  </strong>
                </span>
                {googleSyncState.lastCron5pmAt && (
                  <span>
                    Last 5 PM Cron:{' '}
                    <strong className="text-blue-200">
                      {new Date(googleSyncState.lastCron5pmAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    </strong>
                  </span>
                )}
              </div>
            </div>
          )}

          {googleOutcome?.subjectSummaries && (
            <div className="mt-3 pt-3 border-t border-indigo-800/50">
              <div className="text-[11px] font-semibold text-slate-300 mb-2">Latest Sync Breakdown:</div>
              <div className="flex flex-wrap gap-2">
                {googleOutcome.subjectSummaries.map((sub: any) => (
                  <div key={sub.code} className="bg-slate-800/90 border border-slate-700 px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-2">
                    <span className="font-semibold text-blue-300">{sub.code}</span>
                    <span className="text-slate-400">· {sub.studentsFound} synced</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      <div className="relative flex items-center py-2">
        <div className="grow border-t border-slate-300"></div>
        <span className="shrink mx-4 text-slate-400 text-xs uppercase tracking-wider font-semibold">OR Upload Local .xlsx File Manually</span>
        <div className="grow border-t border-slate-300"></div>
      </div>

      {/* ---------------------------------------------------------- upload --- */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              {isTg ? '1 · TG overall scope' : '1 · Subject & section'}
            </label>
            {isTg ? (
              <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-3 leading-relaxed">
                The target student set is resolved live from the TG authority tables (section assignment and
                explicit student assignments). Rows for students outside your TG scope are rejected as
                <span className="font-semibold"> INVALID</span> — they are never silently written.
              </div>
            ) : loadingAssignments ? (
              <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
                <Loader2 size={14} className="animate-spin" /> Loading assignments…
              </div>
            ) : assignments.length === 0 ? (
              <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-3">
                No active subject assignment is linked to your account.
              </div>
            ) : (
              <select
                value={selectedId}
                onChange={(e) => { setSelectedId(e.target.value); resetFlow(); }}
                className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              >
                {assignments.map((a) => (
                  <option key={a.assignment_id} value={a.assignment_id}>
                    {a.subject_code} — {a.subject_name} · {a.section_name} ({a.student_count} students)
                  </option>
                ))}
              </select>
            )}
            {selected && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-[11px]">
                <div className="bg-slate-50 rounded-lg px-2.5 py-2">
                  <div className="text-slate-500">Session</div>
                  <div className="font-medium text-slate-800">{selected.session_name}</div>
                </div>
                <div className="bg-slate-50 rounded-lg px-2.5 py-2">
                  <div className="text-slate-500">Semester</div>
                  <div className="font-medium text-slate-800">{selected.semester_name}</div>
                </div>
                <div className="bg-slate-50 rounded-lg px-2.5 py-2">
                  <div className="text-slate-500">Section</div>
                  <div className="font-medium text-slate-800">{selected.section_name}</div>
                </div>
                <div className="bg-slate-50 rounded-lg px-2.5 py-2">
                  <div className="text-slate-500">Students</div>
                  <div className="font-medium text-slate-800">{selected.student_count}</div>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              2 · Updated workbook (.xlsx)
            </label>
            <label className="flex items-center gap-3 border-2 border-dashed border-slate-300 hover:border-blue-400 rounded-lg px-3.5 py-3 cursor-pointer transition-colors bg-slate-50/50">
              <UploadCloud size={20} className="text-slate-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-sm text-slate-800 truncate">{file ? file.name : 'Choose an Excel workbook'}</div>
                <div className="text-[11px] text-slate-500">
                  {file ? `${(file.size / 1024).toFixed(0)} KB selected` : 'Complete updated sheet — no manual re-entry required'}
                </div>
              </div>
              <input
                ref={fileInput}
                type="file"
                accept=".xlsx,.xlsm,.xls"
                className="hidden"
                onChange={(e) => { setFile(e.target.files?.[0] ?? null); setActive(null); setPreview(null); setApplied(null); }}
              />
            </label>
            <button
              onClick={() => void upload()}
              disabled={!file || (!isTg && !selected) || uploading}
              className="mt-3 inline-flex items-center justify-center gap-2 w-full bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg px-4 py-2.5 transition-colors"
            >
              {uploading ? <Loader2 size={16} className="animate-spin" /> : <UploadCloud size={16} />}
              {uploading ? 'Inspecting workbook…' : 'Upload & inspect'}
            </button>
            <p className="text-[10px] text-slate-400 mt-2 leading-relaxed">
              Safe by design: exact re-uploads are rejected as duplicates, absent students are never
              deleted, and manual/admin edits are protected as conflicts.
            </p>
          </div>
        </div>
      </section>

      {/* --------------------------------------------------------- mapping --- */}
      {active && active.status === 'AWAITING_MAPPING' && activeSheet && (
        <section className="bg-amber-50/60 border border-amber-200 rounded-xl p-4 sm:p-5">
          <div className="flex items-start gap-2">
            <AlertTriangle size={18} className="text-amber-600 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-amber-900">Column mapping required</h2>
              <p className="text-xs text-amber-800 mt-0.5">
                The workbook shape contains columns the engine will not guess. Map each one to a {isTg ? 'TG-owned' : 'subject'}
                field or explicitly Ignore it. Your decisions are remembered for future uploads of this shape.
              </p>
            </div>
          </div>
          <div className="mt-4 space-y-2">
            {unknownColumns.map((col) => (
              <div key={col.columnIndex} className="flex flex-col sm:flex-row sm:items-center gap-2 bg-white border border-amber-200 rounded-lg px-3 py-2.5">
                <div className="min-w-0 sm:w-1/2">
                  <div className="text-xs font-medium text-slate-800 truncate">“{col.rawHeader}”</div>
                  <div className="text-[10px] text-slate-400">column {col.columnIndex + 1} · sheet “{activeSheet.name}”</div>
                </div>
                <select
                  value={decisions[col.columnIndex] ?? ''}
                  onChange={(e) => setDecisions((d) => ({ ...d, [col.columnIndex]: e.target.value }))}
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white flex-1 focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                >
                  <option value="">— choose what this column contains —</option>
                  <option value="IGNORE">Ignore this column (not imported)</option>
                  {(active.allowedFields ?? []).map((f) => (
                    <option key={f} value={f}>{fieldLabel(f)}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <button
            onClick={() => void submitMapping()}
            disabled={mappingSaving}
            className="mt-4 inline-flex items-center gap-2 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white text-sm font-medium rounded-lg px-4 py-2.5"
          >
            {mappingSaving ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
            {mappingSaving ? 'Saving mapping…' : 'Confirm mapping'}
          </button>
        </section>
      )}

      {/* --------------------------------------------------------- preview --- */}
      {active && active.status === 'AWAITING_CONFIRM' && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Workbook ready for review</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {activeSheet?.name} · {activeSheet?.stats.dataRows ?? 0} data rows ·{' '}
                {activeSheet?.stats.mappedColumns ?? 0} mapped columns
                {active.mappingReused ? ' · saved mapping reused' : ''}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void loadPreview()}
                disabled={previewing}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg px-3.5 py-2 disabled:opacity-50"
              >
                {previewing ? <Loader2 size={15} className="animate-spin" /> : <ArrowRight size={15} />}
                {previewing ? 'Building preview…' : 'Preview changes'}
              </button>
              {preview && (
                <button
                  onClick={() => void apply()}
                  disabled={applying}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 rounded-lg px-3.5 py-2"
                >
                  {applying ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                  {applying ? 'Applying…' : 'Apply synchronization'}
                </button>
              )}
            </div>
          </div>

          {preview && (
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                <CountTile label="Changed" value={preview.counts.changed} tone="text-emerald-700" />
                <CountTile label="Unchanged" value={preview.counts.unchanged} />
                <CountTile label="Invalid" value={preview.counts.invalid} tone={preview.counts.invalid ? 'text-rose-700' : 'text-slate-900'} />
                <CountTile label="Conflicts" value={preview.counts.conflict} tone={preview.counts.conflict ? 'text-amber-700' : 'text-slate-900'} />
                <CountTile label="New records" value={preview.counts.new} />
                <CountTile label="Absent from file" value={preview.counts.missingFromWorkbook} />
              </div>

              {preview.counts.missingFromWorkbook > 0 && (
                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  {preview.counts.missingFromWorkbook} enrolled student(s) are not in this workbook and will be
                  left untouched: {preview.missingEnrollmentsLimited.join(', ')}
                  {preview.counts.missingFromWorkbook > preview.missingEnrollmentsLimited.length ? '…' : ''}
                </div>
              )}

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="max-h-80 overflow-y-auto">
                  <table className="w-full text-[11px]">
                    <thead className="bg-slate-50 text-slate-500 sticky top-0">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Row</th>
                        <th className="text-left font-medium px-3 py-2">Enrollment</th>
                        <th className="text-left font-medium px-3 py-2">Outcome</th>
                        <th className="text-left font-medium px-3 py-2">Field-level detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {noteworthyRows.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                            No effective changes — the workbook matches the central database.
                          </td>
                        </tr>
                      ) : noteworthyRows.map((row) => (
                        <tr key={`${row.rowNumber}-${row.enrollment}`} className="align-top">
                          <td className="px-3 py-2 text-slate-500">{row.rowNumber}</td>
                          <td className="px-3 py-2 font-medium text-slate-800">{row.enrollment || '—'}</td>
                          <td className="px-3 py-2">
                            <span className={`inline-flex px-2 py-0.5 rounded-full border font-medium ${statusStyle(
                              row.rowOutcome === 'APPLIED' ? 'COMPLETED'
                                : row.rowOutcome === 'INVALID' ? 'FAILED'
                                : row.rowOutcome === 'CONFLICT' ? 'AWAITING_MAPPING'
                                : 'PENDING'
                            )}`}>
                              {row.rowOutcome}
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            {row.fields.filter((f) => f.outcome !== 'UNCHANGED').length === 0 ? (
                              <span className="text-slate-400">No field changes</span>
                            ) : (
                              <div className="space-y-0.5">
                                {row.fields.filter((f) => f.outcome !== 'UNCHANGED').map((f, idx) => (
                                  <div key={`${f.field}-${idx}`} className="text-slate-600">
                                    <span className="font-medium text-slate-800">{fieldLabel(f.field)}</span>
                                    {f.outcome === 'APPLIED' || f.outcome === 'NEW_RECORD' ? (
                                      <>
                                        {': '}
                                        <span className="text-slate-400">{displayValue(f.oldValue)}</span>
                                        {' → '}
                                        <span className="text-slate-900 font-medium">{displayValue(f.newValue)}</span>
                                      </>
                                    ) : (
                                      <span className={`ml-1 ${f.outcome === 'INVALID' ? 'text-rose-700' : 'text-amber-700'}`}>
                                        {f.outcome}{f.detail ? ` — ${f.detail}` : ''}
                                      </span>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="text-[10px] text-slate-400">
                Preview shows up to 100 rows; applying uses the full revalidated plan. Students absent from
                the workbook are reported, never deleted.
              </p>
            </div>
          )}
        </section>
      )}

      {/* ---------------------------------------------------------- applied --- */}
      {applied && (
        <section className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 sm:p-5">
          <div className="flex items-start gap-2">
            <CheckCircle2 size={18} className="text-emerald-600 mt-0.5" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-emerald-900">Synchronization applied</h2>
              <p className="text-xs text-emerald-800 mt-0.5">
                {applied.counts.changed} field change(s) written · {applied.counts.unchanged} unchanged ·{' '}
                {applied.counts.invalid} invalid · {applied.counts.conflict} conflict(s)
                {applied.counts.missing > 0 ? ` · ${applied.counts.missing} student(s) absent from file left untouched` : ''}
                {applied.staleRecords > 0 ? ` · ${applied.staleRecords} verified clearance(s) marked stale` : ''}.
              </p>
            </div>
            <button onClick={() => setApplied(null)} className="ml-auto text-emerald-600 hover:text-emerald-800 text-xs">Dismiss</button>
          </div>
        </section>
      )}

      {/* ---------------------------------------------------------- history --- */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <History size={16} className="text-slate-500" /> Import history
          </h2>
          <button
            onClick={() => void loadHistory()}
            className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800"
          >
            {historyLoading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Reload
          </button>
        </div>
        {history.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-400">
            {historyLoading ? 'Loading…' : 'No imports yet. Your first upload will appear here.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">Uploaded</th>
                  <th className="text-left font-medium px-4 py-2.5">Workbook</th>
                  <th className="text-left font-medium px-4 py-2.5">{isTg ? 'Target' : 'Subject'}</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Rows</th>
                  <th className="text-right font-medium px-4 py-2.5">Changed</th>
                  <th className="text-right font-medium px-4 py-2.5">Invalid / Conflict</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((h) => (
                  <tr key={h.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{fmtDate(h.created_at)}</td>
                    <td className="px-4 py-2.5 text-slate-800 max-w-[220px] truncate" title={h.original_filename}>{h.original_filename}</td>
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                      {isTg ? 'TG overall' : `${h.subject_code ?? '—'}${h.section_name ? ` · ${h.section_name}` : ''}`}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium ${statusStyle(h.status)}`}>
                        {h.status === 'COMPLETED' ? <CheckCircle2 size={11} />
                          : h.status === 'FAILED' ? <XCircle size={11} />
                          : <Clock size={11} />}
                        {h.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-700">{h.rows_total ?? 0}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">{h.rows_changed ?? 0}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">
                      {h.rows_invalid ?? 0} / {h.rows_conflict ?? 0}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default ExcelSyncPage;
