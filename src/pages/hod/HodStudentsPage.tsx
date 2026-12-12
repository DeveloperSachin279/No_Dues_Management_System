import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, CheckCircle2, ChevronRight, Clock, FileSpreadsheet,
  Loader2, RefreshCw, Search, ShieldCheck, Users, X, XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import { formatInr, resolveRemainingFee } from '../../utils/format';

/* HOD student directory — department-wide roster plus a 360° student view.
 * Real endpoints: GET /api/hod/students, GET /api/hod/students/:id,
 * GET /api/hod/overview (section filter options). No fabricated values. */

interface HodStudent {
  id: string;
  enrollment_number: string;
  full_name: string;
  email: string | null;
  section_id: string;
  section_name: string;
  semester_number?: number | null;
  semester_name: string;
  subject_rows: number;
  verified: number;
  forwarded: number;
  returned: number;
  blocked: number;
  stale_subjects: number;
  evaluated: number;
  eligible: number;
  not_eligible: number;
  data_pending: number;
  erp_attendance_pct: number | null;
  erp_attendance_total: number | null;
  erp_attendance_present: number | null;
  fees_cleared: boolean | null;
  pua_cleared?: boolean | null;
  form_submitted?: boolean | null;
  project_verified?: boolean | null;
  sheet_data?: any;
  total_dues: number;
  tg_data_status: 'COMPLETE' | 'PARTIAL' | 'MISSING';
  tg_stage: string;
  tg_stale_reason: string | null;
  hod_stage: string;
  hod_decided_at: string | null;
  hod_remarks: string | null;
  updated_at: string | null;
  sem7_subjects_ready?: boolean;
  can_hod_approve?: boolean;
}

interface RosterResponse {
  students: HodStudent[];
  summary: {
    total: number;
    complete: number;
    partial: number;
    missing: number;
    outstanding: number;
    fees_cleared: number;
    hod_pending: number;
    hod_approved: number;
    hod_rejected: number;
    with_stale: number;
  };
  sections?: SectionOption[];
}

interface DetailResponse {
  student: {
    id: string;
    enrollment_number: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    status: string;
    section_id: string;
    section_name: string;
    semester_name: string;
    session_name: string;
    department_code: string | null;
    department_name: string | null;
  };
  tg_record: null | {
    erp_attendance_total: number | null;
    erp_attendance_present: number | null;
    erp_attendance_pct: string | number | null;
    effective_pct: number | null;
    fees_cleared: boolean | null;
    library_dues: string | number | null;
    hostel_dues: string | number | null;
    transport_dues: string | number | null;
    other_dues: string | number | null;
    total_dues: number;
    pua_cleared?: boolean | null;
    form_submitted?: boolean | null;
    certificates_verified?: boolean | null;
    project_verified?: boolean | null;
    sheet_data?: any;
    tg_remarks: string | null;
    data_status: string;
    updated_at: string | null;
  };
  tg_clearance: {
    tg_stage: string;
    verified_at: string | null;
    remarks: string | null;
    stale_reason: string | null;
    updated_at?: string;
  };
  hod_approval: {
    hod_stage: string;
    decided_at: string | null;
    remarks: string | null;
    form_forwarded_at: string | null;
    updated_at?: string;
  };
  subjects: Array<{
    subject_code: string;
    subject_name: string;
    section_name: string;
    faculty_stage: string;
    verified_at: string | null;
    stale_reason: string | null;
    remarks: string | null;
    eligibility_status: string | null;
    attendance_pct: string | number | null;
    mst_final_marks: string | number | null;
    assignments_completed: number | null;
    assignments_required: number | null;
    sheet_data?: any;
    faculty_names: string | null;
    sem7_tg_cleared?: boolean;
    sem7_assignments_completed?: number;
    sem7_assignments_required?: number;
    sem7_labs_completed?: number;
    sem7_labs_required?: number;
    sem7_additional_completed?: number;
    sem7_additional_required?: number;
    sem7_missing_reasons?: string[];
  }>;
  approval_actions: Array<{
    id: string;
    actor_role: string;
    action: string;
    record_type: string;
    entry_stage: string | null;
    exit_stage: string | null;
    reason: string | null;
    created_at: string;
    actor_name: string | null;
  }>;
  summary: {
    subjects_total: number;
    verified: number;
    forwarded: number;
    returned: number;
    stale: number;
    eligible: number;
    not_eligible: number;
    data_pending: number;
    not_evaluated: number;
    tg_data_status: string;
    tg_stage: string;
    hod_stage: string;
    total_dues: number;
    sem7_subjects_ready?: boolean;
  };
}

interface SectionOption { id: string; name: string; semester_number?: number }

const DATA_META: Record<string, { cls: string; icon: React.ElementType }> = {
  COMPLETE: { cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: CheckCircle2 },
  PARTIAL: { cls: 'bg-amber-50 text-amber-700 border-amber-200', icon: Clock },
  MISSING: { cls: 'bg-rose-50 text-rose-700 border-rose-200', icon: XCircle },
};

function DataBadge({ status }: { status: string }) {
  const meta = DATA_META[status] ?? DATA_META.MISSING;
  const Icon = meta.icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border font-medium px-2 py-0.5 text-[10px] ${meta.cls}`}>
      <Icon size={11} /> {status}
    </span>
  );
}

const STAGE_META: Record<string, string> = {
  NOT_STARTED: 'bg-slate-100 text-slate-600 border-slate-200',
  PENDING_VERIFICATION: 'bg-amber-50 text-amber-700 border-amber-200',
  VERIFIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  RETURNED_FOR_CORRECTION: 'bg-rose-50 text-rose-700 border-rose-200',
  FORWARDED: 'bg-blue-50 text-blue-700 border-blue-200',
  BLOCKED: 'bg-rose-100 text-rose-800 border-rose-300',
  DATA_PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  DATA_AVAILABLE: 'bg-sky-50 text-sky-700 border-sky-200',
  PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  FORM_FORWARDED: 'bg-blue-50 text-blue-700 border-blue-200',
  CERTIFICATE_ISSUED: 'bg-emerald-50 text-emerald-800 border-emerald-300',
};

function StageBadge({ stage }: { stage: string }) {
  return (
    <span className={`inline-flex items-center rounded-full border font-medium px-2 py-0.5 text-[10px] whitespace-nowrap ${STAGE_META[stage] ?? STAGE_META.NOT_STARTED}`}>
      {stage.replace(/_/g, ' ')}
    </span>
  );
}

function inr(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n);
}

function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

const StatTile: React.FC<{ label: string; value: React.ReactNode; tone?: string }> = ({ label, value, tone }) => (
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
    <div className={`text-lg font-semibold leading-tight mt-0.5 ${tone ?? 'text-slate-900'}`}>{value}</div>
  </div>
);

export const HodStudentsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [data, setData] = useState<RosterResponse | null>(null);
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [semesterFilter, setSemesterFilter] = useState(() => searchParams.get('semester') || '');
  const [sectionFilter, setSectionFilter] = useState('');
  const [dataFilter, setDataFilter] = useState('');
  const [tgStageFilter, setTgStageFilter] = useState('');
  const [hodStageFilter, setHodStageFilter] = useState('');
  const [duesFilter, setDuesFilter] = useState('');

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [hodRemarks, setHodRemarks] = useState('');
  const [decisionBusy, setDecisionBusy] = useState<'APPROVE' | 'REJECT' | 'RETURN' | null>(null);
  const [rowApprovingId, setRowApprovingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkTargetIds, setBulkTargetIds] = useState<string[] | null>(null);
  const [bulkRemarks, setBulkRemarks] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const suffix = forceRefresh ? '?refresh=1' : '';
      const loadedRoster = await api.get<RosterResponse>(`/api/hod/students${suffix}`);
      setData(loadedRoster);
      if (Array.isArray(loadedRoster.sections)) {
        setSections(loadedRoster.sections);
      }
      const readySet = new Set(
        loadedRoster.students.filter((st) => st.can_hod_approve === true).map((st) => st.id)
      );
      setSelectedIds((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set<string>();
        for (const id of prev) {
          if (readySet.has(id)) next.add(id);
        }
        return next;
      });
    } catch (err: any) {
      setError(err?.message || 'Could not load the student directory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = useCallback(async (id: string) => {
    setDetailId(id);
    setDetail(null);
    setDetailLoading(true);
    setDecisionError(null);
    setNotice(null);
    try {
      const loaded = await api.get<DetailResponse>(`/api/hod/students/${id}`);
      setDetail(loaded);
      setHodRemarks('');
    } catch (err: any) {
      setError(err?.message || 'Could not load the student detail.');
      setDetailId(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const urlStudentId = searchParams.get('studentId');
  useEffect(() => {
    if (urlStudentId && urlStudentId !== detailId) {
      void openDetail(urlStudentId);
    }
  }, [urlStudentId, detailId, openDetail]);

  const closeDetail = () => {
    setDetailId(null);
    setDetail(null);
    setDecisionError(null);
    if (searchParams.has('studentId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('studentId');
      setSearchParams(next, { replace: true });
    }
  };

  const runDecision = async (action: 'APPROVE' | 'REJECT' | 'RETURN') => {
    if (!detail) return;
    setDecisionError(null);
    setNotice(null);
    if ((action === 'REJECT' || action === 'RETURN') && !hodRemarks.trim()) {
      setDecisionError(`Remarks are required when choosing ${action}.`);
      return;
    }
    setDecisionBusy(action);
    try {
      const result = await api.post<{ exit_stage: string; sheet_sync?: { ok: boolean; cell?: string; tabName?: string; message?: string } | null }>(
        `/api/clearance/hod/students/${detail.student.id}/action`,
        { action, remarks: hodRemarks.trim() || undefined }
      );
      if (action === 'APPROVE') {
        const sheetNote = result.sheet_sync?.ok
          ? ` Google Sheet updated (${result.sheet_sync.tabName}!${result.sheet_sync.cell} = Approved).`
          : (result.sheet_sync?.message ? ` Note: ${result.sheet_sync.message}` : '');
        setNotice(`No-dues clearance approved for ${detail.student.enrollment_number}.${sheetNote}`);
      } else {
        setNotice(`HOD decision recorded (${result.exit_stage.replace(/_/g, ' ')}) for ${detail.student.enrollment_number}.`);
      }
      await load();
      const refreshed = await api.get<DetailResponse>(`/api/hod/students/${detail.student.id}`);
      setDetail(refreshed);
      setHodRemarks('');
    } catch (err: any) {
      setDecisionError(err?.message || 'The HOD decision failed.');
    } finally {
      setDecisionBusy(null);
    }
  };

  const approveRowDirect = async (student: HodStudent, e: React.MouseEvent) => {
    e.stopPropagation();
    if (rowApprovingId !== null) return;
    setError(null);
    setNotice(null);
    setRowApprovingId(student.id);
    try {
      const result = await api.post<{ exit_stage: string; sheet_sync?: { ok: boolean; cell?: string; tabName?: string; message?: string } | null }>(
        `/api/clearance/hod/students/${student.id}/action`,
        { action: 'APPROVE' }
      );
      const sheetNote = result.sheet_sync?.ok
        ? ` Google Sheet updated (${result.sheet_sync.tabName}!${result.sheet_sync.cell} = Approved).`
        : (result.sheet_sync?.message ? ` Note: ${result.sheet_sync.message}` : '');
      setNotice(`No-dues clearance approved for ${student.enrollment_number}.${sheetNote}`);
      setData((prev) =>
        prev
          ? {
              ...prev,
              students: prev.students.map((row) =>
                row.id === student.id ? { ...row, hod_stage: 'APPROVED', can_hod_approve: false } : row
              ),
            }
          : prev
      );
      await load();
      if (detailId === student.id) {
        const refreshed = await api.get<DetailResponse>(`/api/hod/students/${student.id}`);
        setDetail(refreshed);
      }
    } catch (err: any) {
      setError(err?.message || 'The HOD approval failed.');
    } finally {
      setRowApprovingId(null);
    }
  };

  const isRowApprovable = (s: HodStudent): boolean =>
    s.can_hod_approve ??
    (['PENDING', 'RETURNED_FOR_CORRECTION'].includes(s.hod_stage) &&
      s.tg_stage === 'FORWARDED' &&
      !s.tg_stale_reason &&
      s.tg_data_status === 'COMPLETE' &&
      s.fees_cleared === true &&
      s.total_dues === 0 &&
      s.subject_rows > 0 &&
      s.verified + s.forwarded >= s.subject_rows &&
      s.stale_subjects === 0);

  const semesterScopedStudents = useMemo(() => {
    const list = data?.students ?? [];
    if (!semesterFilter) return list;
    return list.filter((s) => String(s.semester_number ?? '') === semesterFilter);
  }, [data?.students, semesterFilter]);

  const summaryStats = useMemo(() => {
    const list = semesterScopedStudents;
    return {
      total: list.length,
      complete: list.filter((s) => s.tg_data_status === 'COMPLETE').length,
      partial: list.filter((s) => s.tg_data_status === 'PARTIAL').length,
      missing: list.filter((s) => s.tg_data_status === 'MISSING').length,
      outstanding: list.filter((s) => s.total_dues > 0).length,
      fees_cleared: list.filter((s) => s.fees_cleared === true).length,
      hod_pending: list.filter((s) => s.hod_stage === 'PENDING').length,
      hod_approved: list.filter((s) => ['APPROVED', 'FORM_FORWARDED', 'CERTIFICATE_ISSUED'].includes(s.hod_stage)).length,
    };
  }, [semesterScopedStudents]);

  const filteredStudents = useMemo(() => {
    const term = search.trim().toLowerCase();
    return semesterScopedStudents.filter((s) => {
      if (term && !s.enrollment_number.toLowerCase().includes(term) && !s.full_name.toLowerCase().includes(term)) {
        return false;
      }
      if (sectionFilter && s.section_id !== sectionFilter) return false;
      if (dataFilter && s.tg_data_status !== dataFilter) return false;
      if (tgStageFilter && s.tg_stage !== tgStageFilter) return false;
      if (hodStageFilter && s.hod_stage !== hodStageFilter) return false;
      if (duesFilter === 'OUTSTANDING' && !(s.total_dues > 0)) return false;
      if (duesFilter === 'CLEARED' && !(s.total_dues === 0 && s.fees_cleared === true)) return false;
      return true;
    });
  }, [semesterScopedStudents, search, sectionFilter, dataFilter, tgStageFilter, hodStageFilter, duesFilter]);

  const readyVisibleStudents = filteredStudents.filter(isRowApprovable);
  const allReadySelected =
    readyVisibleStudents.length > 0 && readyVisibleStudents.every((s) => selectedIds.has(s.id));
  const selectedReadyCount = readyVisibleStudents.filter((s) => selectedIds.has(s.id)).length;

  const toggleSelectRow = (id: string, e: React.MouseEvent | React.ChangeEvent) => {
    e.stopPropagation();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllReady = () => {
    if (allReadySelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(readyVisibleStudents.map((s) => s.id)));
    }
  };

  const runBulkApprove = async () => {
    if (!bulkTargetIds || bulkTargetIds.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.post<{
        approved_count: number;
        skipped_count: number;
        approved: Array<{ student_id: string; enrollment_number: string; exit_stage: string }>;
        skipped: Array<{ student_id: string; enrollment_number: string | null; reason: string }>;
        sheet_sync?: { ok: boolean; updatedCells?: number; message?: string };
      }>('/api/clearance/hod/students/bulk-approve', {
        studentIds: bulkTargetIds,
        remarks: bulkRemarks.trim() || undefined,
      });

      const approvedIds = new Set((result.approved ?? []).map((a) => a.student_id));
      const sheetSummary = result.sheet_sync?.message
        ? ` Sheet write-back: ${result.sheet_sync.message}`
        : '';
      const skippedSummary =
        result.skipped_count > 0
          ? ` (${result.skipped_count} skipped: ${result.skipped
              .slice(0, 3)
              .map((x) => `${x.enrollment_number ?? x.student_id}: ${x.reason}`)
              .join('; ')})`
          : '';

      setNotice(
        `Bulk approved ${result.approved_count} student(s).${sheetSummary}${skippedSummary}`
      );
      setData((prev) =>
        prev
          ? {
              ...prev,
              students: prev.students.map((row) =>
                approvedIds.has(row.id) ? { ...row, hod_stage: 'APPROVED', can_hod_approve: false } : row
              ),
            }
          : prev
      );
      setSelectedIds(new Set());
      setBulkTargetIds(null);
      setBulkRemarks('');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Bulk HOD approval failed.');
      setBulkTargetIds(null);
    } finally {
      setBulkBusy(false);
    }
  };

  const hodStage = detail?.hod_approval.hod_stage ?? 'PENDING';
  const decisionOpen = detail !== null && ['PENDING', 'RETURNED_FOR_CORRECTION'].includes(hodStage);
  const isSem7Detail = Boolean(
    detail && (/7/.test(detail.student.semester_name || '') || detail.tg_record?.sheet_data?.source === '7th_sem_tg_sheet')
  );
  const tgForwarded = detail?.summary.tg_stage === 'FORWARDED' && !detail?.tg_clearance?.stale_reason;
  const dataComplete = detail?.summary.tg_data_status === 'COMPLETE';
  const feesCleared = detail?.tg_record?.fees_cleared === true;
  const zeroDues = !!detail?.tg_record && (detail.summary.total_dues ?? 0) === 0;
  const subjectsCleared =
    detail !== null
    && detail.subjects.length > 0
    && detail.subjects.every((s) => ['VERIFIED', 'FORWARDED'].includes(s.faculty_stage) && !s.stale_reason);
  const projectVerifiedOk = detail?.tg_record?.project_verified === true;
  const sem7ChecklistOk = !isSem7Detail || (detail?.tg_record?.pua_cleared === true && detail?.tg_record?.form_submitted === true && detail?.summary.sem7_subjects_ready !== false);
  const canApprove = decisionOpen && tgForwarded && dataComplete && feesCleared && zeroDues && subjectsCleared && projectVerifiedOk && sem7ChecklistOk;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/hod" className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800">
            <ArrowLeft size={12} /> Department overview
          </Link>
          <h1 className="text-lg font-semibold text-slate-900 mt-1">Student Directory</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            All active students · TG data, dues, subject clearance and HOD approval state
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/hod/excel"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3 py-2"
          >
            <FileSpreadsheet size={14} /> Excel Sync
          </Link>
          <button
            onClick={() => void load(true)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3 py-2"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-4 py-3 text-xs">
          <AlertTriangle size={15} className="mt-0.5" /> {error}
          <button className="ml-auto text-rose-500" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-4 py-3 text-xs">
          <CheckCircle2 size={15} className="mt-0.5" /> {notice}
          <button className="ml-auto text-emerald-500" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}

      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2.5">
          <StatTile label="Students" value={summaryStats.total} />
          <StatTile label="TG complete" value={summaryStats.complete} tone="text-emerald-700" />
          <StatTile label="TG partial" value={summaryStats.partial} tone="text-amber-700" />
          <StatTile label="TG missing" value={summaryStats.missing} tone="text-rose-700" />
          <StatTile label="Outstanding" value={summaryStats.outstanding} tone="text-rose-700" />
          <StatTile label="Fees cleared" value={summaryStats.fees_cleared} tone="text-emerald-700" />
          <StatTile label="HOD pending" value={summaryStats.hod_pending} tone="text-amber-700" />
          <StatTile label="HOD approved" value={summaryStats.hod_approved} tone="text-emerald-700" />
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[190px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search enrollment number or name…"
              className="w-full text-xs border border-slate-300 rounded-lg pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>
          <select
            value={semesterFilter}
            onChange={(e) => { setSemesterFilter(e.target.value); setSectionFilter(''); }}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">All semesters</option>
            <option value="5">Semester 5</option>
            <option value="7">Semester 7</option>
          </select>
          <select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">All sections</option>
            {sections
              .filter((s) => !semesterFilter || !s.semester_number || String(s.semester_number) === semesterFilter)
              .map((s) => <option key={s.id} value={s.id}>{s.semester_number ? `Sem ${s.semester_number} ` : ''}Sec {s.name}</option>)}
          </select>
          <select
            value={dataFilter}
            onChange={(e) => setDataFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">All TG data</option>
            <option value="COMPLETE">Complete</option>
            <option value="PARTIAL">Partial</option>
            <option value="MISSING">Missing</option>
          </select>
          <select
            value={tgStageFilter}
            onChange={(e) => setTgStageFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">All TG stages</option>
            <option value="NOT_STARTED">Not started</option>
            <option value="PENDING_VERIFICATION">Pending verification</option>
            <option value="VERIFIED">Verified (Not forwarded)</option>
            <option value="RETURNED_FOR_CORRECTION">Returned</option>
            <option value="FORWARDED">Verified &amp; Forwarded</option>
            <option value="BLOCKED">Blocked</option>
          </select>
          <select
            value={hodStageFilter}
            onChange={(e) => setHodStageFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">All HOD stages</option>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="RETURNED_FOR_CORRECTION">Returned</option>
            <option value="FORM_FORWARDED">Form forwarded</option>
            <option value="CERTIFICATE_ISSUED">Certificate issued</option>
          </select>
          <select
            value={duesFilter}
            onChange={(e) => setDuesFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">All dues states</option>
            <option value="OUTSTANDING">Outstanding dues</option>
            <option value="CLEARED">Dues cleared</option>
          </select>
          <button
            onClick={() => void load(true)}
            className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 px-1"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Reload
          </button>
        </div>

        {/* Bulk Selection & One-Click Approve Toolbar */}
        {data && filteredStudents.length > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/90 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-600 font-medium">
                Ready for HOD Approval:{' '}
                <strong className={readyVisibleStudents.length > 0 ? 'text-emerald-700' : 'text-slate-800'}>
                  {readyVisibleStudents.length}
                </strong>{' '}
                of {filteredStudents.length} shown
              </span>
              {!(tgStageFilter === 'FORWARDED' && hodStageFilter === 'PENDING') ? (
                <button
                  type="button"
                  onClick={() => {
                    setTgStageFilter('FORWARDED');
                    setHodStageFilter('PENDING');
                  }}
                  className="text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg px-2.5 py-1 transition-colors"
                >
                  Filter: Verified &amp; Pending Only
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setTgStageFilter('');
                    setHodStageFilter('');
                  }}
                  className="text-[11px] font-semibold text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg px-2.5 py-1 transition-colors"
                >
                  Show All Stages
                </button>
              )}
              {readyVisibleStudents.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAllReady}
                  className="text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg px-2.5 py-1 transition-colors"
                >
                  {allReadySelected ? 'Deselect All' : `Select All Ready (${readyVisibleStudents.length})`}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedReadyCount > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="text-[11px] text-slate-500 hover:text-slate-800 px-2 py-1"
                  >
                    Clear ({selectedReadyCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const ids = readyVisibleStudents.filter((s) => selectedIds.has(s.id)).map((s) => s.id);
                      if (ids.length > 0) setBulkTargetIds(ids);
                    }}
                    disabled={bulkBusy || rowApprovingId !== null}
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 rounded-lg px-3 py-1.5 shadow-2xs"
                  >
                    <CheckCircle2 size={13} />
                    Approve Selected ({selectedReadyCount})
                  </button>
                </>
              )}
              {readyVisibleStudents.length > 0 && selectedReadyCount !== readyVisibleStudents.length && (
                <button
                  type="button"
                  onClick={() => setBulkTargetIds(readyVisibleStudents.map((s) => s.id))}
                  disabled={bulkBusy || rowApprovingId !== null}
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded-lg px-3 py-1.5 shadow-2xs"
                >
                  <ShieldCheck size={13} />
                  Approve All Ready ({readyVisibleStudents.length})
                </button>
              )}
            </div>
          </div>
        )}

        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 text-xs text-slate-500 py-12">
            <Loader2 size={16} className="animate-spin" /> Loading student directory…
          </div>
        ) : !data || filteredStudents.length === 0 ? (
          <div className="py-12 text-center">
            <Users size={22} className="mx-auto text-slate-300" />
            <p className="text-xs text-slate-500 mt-2">No students match the current filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="w-9 px-3 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={allReadySelected}
                      disabled={readyVisibleStudents.length === 0}
                      onChange={toggleSelectAllReady}
                      title={readyVisibleStudents.length > 0 ? `Select all ${readyVisibleStudents.length} ready student(s)` : 'No ready students to select'}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    />
                  </th>
                  <th className="text-left font-semibold px-4 py-2.5">Enrollment</th>
                  <th className="text-left font-semibold px-4 py-2.5">Student</th>
                  <th className="text-left font-semibold px-3 py-2.5">Sem / Sec</th>
                  <th className="text-right font-semibold px-3 py-2.5">Total Att.</th>
                  <th className="text-center font-semibold px-3 py-2.5">Fees</th>
                  <th className="text-center font-semibold px-3 py-2.5">TG Data</th>
                  <th className="text-center font-semibold px-3 py-2.5">TG Stage</th>
                  <th className="text-center font-semibold px-4 py-2.5">HOD Approval</th>
                  <th className="w-6" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStudents.map((s) => {
                  const isApproved = ['APPROVED', 'FORM_FORWARDED', 'CERTIFICATE_ISSUED'].includes(s.hod_stage);
                  const isRejected = s.hod_stage === 'REJECTED';
                  const canApproveRow = isRowApprovable(s);
                  const missingHints: string[] = [];
                  if (s.tg_stage !== 'FORWARDED') missingHints.push('TG Stage must be Verified & Forwarded');
                  if (s.tg_stale_reason) missingHints.push('TG clearance is stale');
                  if (s.tg_data_status !== 'COMPLETE') missingHints.push('TG Data must be Complete');
                  if (s.fees_cleared !== true) missingHints.push('Fees must be Nil');
                  if (s.total_dues > 0) missingHints.push(`Outstanding dues ₹${inr(s.total_dues)}`);
                  if (s.subject_rows === 0 || s.verified + s.forwarded < s.subject_rows || s.stale_subjects > 0 || s.sem7_subjects_ready === false) {
                    missingHints.push('All subjects & requirements must be cleared');
                  }
                  if (s.semester_number === 7) {
                    if (s.pua_cleared !== true) missingHints.push('PUA must be Cleared');
                    if (s.form_submitted !== true) missingHints.push('No Dues Form must be Yes');
                  }
                  if (s.project_verified !== true) missingHints.push('Major Project must be verified');

                  return (
                    <tr
                      key={s.id}
                      className={`hover:bg-slate-50/70 cursor-pointer transition-colors ${selectedIds.has(s.id) ? 'bg-emerald-50/40' : ''}`}
                      onClick={() => void openDetail(s.id)}
                    >
                      <td className="px-3 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedIds.has(s.id)}
                          disabled={!canApproveRow}
                          onChange={(e) => toggleSelectRow(s.id, e)}
                          title={canApproveRow ? 'Select for bulk HOD approval' : 'Requires TG Stage Verified & Forwarded first'}
                          className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                        />
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900 whitespace-nowrap">{s.enrollment_number}</td>
                      <td className="px-4 py-2.5 text-slate-700 font-medium max-w-[190px] truncate">{s.full_name}</td>
                      <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">
                        {s.semester_number ? `Sem ${s.semester_number} · ` : ''}{s.section_name}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-700 whitespace-nowrap">
                        {s.erp_attendance_present !== null && s.erp_attendance_present !== undefined ? (
                          <>
                            <span className="font-semibold text-slate-900">
                              {s.erp_attendance_present}{s.erp_attendance_total ? `/${s.erp_attendance_total}` : ''}
                            </span>
                            {s.erp_attendance_pct !== null && (
                              <span className="text-slate-400"> ({s.erp_attendance_pct}%)</span>
                            )}
                          </>
                        ) : (
                          s.erp_attendance_pct === null ? '—' : `${s.erp_attendance_pct}%`
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        {(() => {
                          const feeRemaining = resolveRemainingFee(s.fees_cleared, s.total_dues, s.sheet_data?.fee_raw);
                          if (s.fees_cleared === null) {
                            return <span className="text-amber-600 font-semibold">Pending</span>;
                          }
                          if (s.fees_cleared) {
                            return <span className="text-emerald-700 font-semibold">Nil</span>;
                          }
                          if (feeRemaining > 0) {
                            return (
                              <div className="leading-tight">
                                <span className="text-rose-700 font-bold">₹{formatInr(feeRemaining)}</span>
                                <div className="text-[9px] text-rose-600 font-semibold">Remaining</div>
                              </div>
                            );
                          }
                          return <span className="text-rose-700 font-semibold">Due</span>;
                        })()}
                      </td>
                      <td className="px-3 py-2.5 text-center"><DataBadge status={s.tg_data_status} /></td>
                      <td className="px-3 py-2.5 text-center">
                        {s.tg_stage === 'FORWARDED' ? (
                          <span
                            title="Verified & forwarded to HOD by TG"
                            className="inline-flex items-center gap-1 rounded-full border font-semibold px-2.5 py-0.5 text-[10px] whitespace-nowrap bg-emerald-50 text-emerald-700 border-emerald-200"
                          >
                            <CheckCircle2 size={11} /> Verified
                          </span>
                        ) : s.tg_stage === 'VERIFIED' ? (
                          <span
                            title="Verified by TG — awaiting TG Forward to HOD"
                            className="inline-flex items-center gap-1 rounded-full border font-medium px-2 py-0.5 text-[10px] whitespace-nowrap bg-sky-50 text-sky-700 border-sky-200"
                          >
                            Verified (Await Fwd)
                          </span>
                        ) : (
                          <StageBadge stage={s.tg_stage} />
                        )}
                      </td>
                      <td
                        className="px-4 py-2.5 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isApproved ? (
                          <button
                            type="button"
                            disabled
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-300 cursor-default"
                          >
                            <CheckCircle2 size={11} /> Approved ✓
                          </button>
                        ) : isRejected ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            <XCircle size={11} /> Rejected
                          </span>
                        ) : (
                          <div className="inline-flex flex-col items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => void approveRowDirect(s, e)}
                              disabled={!canApproveRow || rowApprovingId !== null}
                              title={canApproveRow ? 'Click to approve no-dues clearance' : `Locked: ${missingHints.join(' · ')}`}
                              className={`inline-flex items-center gap-1 px-3.5 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                                canApproveRow
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 shadow-2xs cursor-pointer'
                                  : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                              }`}
                            >
                              {rowApprovingId === s.id ? (
                                <Loader2 size={11} className="animate-spin" />
                              ) : (
                                <CheckCircle2 size={11} />
                              )}
                              {rowApprovingId === s.id ? 'Approving…' : 'Approve'}
                            </button>
                            {s.hod_stage === 'RETURNED_FOR_CORRECTION' && (
                              <span className="text-[9px] font-semibold text-amber-700">Returned to TG</span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-2.5 text-slate-300"><ChevronRight size={14} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-[10px] text-slate-400">
        Source: central database. Missing TG data means no TG-owned record exists yet. HOD decisions are shown from
        <span className="font-medium"> hod_approvals</span>; students without a row surface as PENDING — nothing is fabricated.
      </p>

      {/* ---------------------------------------------------- detail drawer --- */}
      {detailId && (
        <div className="fixed inset-0 z-40">
          <div className="absolute inset-0 bg-slate-900/40" onClick={closeDetail} />
          <aside className="absolute right-0 top-0 h-full w-full max-w-3xl bg-white shadow-2xl overflow-y-auto">
            <div className="sticky top-0 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between z-10">
              <div>
                <div className="text-sm font-semibold text-slate-900">{detail?.student.full_name ?? 'Student detail'}</div>
                <div className="text-[10px] text-slate-500">
                  {detail
                    ? `${detail.student.enrollment_number} · Section ${detail.student.section_name} · ${detail.student.semester_name} · ${detail.student.session_name}`
                    : 'Loading…'}
                </div>
              </div>
              <button onClick={closeDetail} className="text-slate-400 hover:text-slate-700 p-1" aria-label="Close detail">
                <X size={18} />
              </button>
            </div>

            {detailLoading || !detail ? (
              <div className="flex items-center justify-center gap-2 text-xs text-slate-500 py-16">
                <Loader2 size={16} className="animate-spin" /> Loading student detail…
              </div>
            ) : (
              <div className="p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <DataBadge status={detail.summary.tg_data_status} />
                    <StageBadge stage={detail.summary.tg_stage} />
                    <StageBadge stage={detail.summary.hod_stage} />
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {detail.student.department_code ? `${detail.student.department_code} · ` : ''}{detail.student.email ?? 'no email'}
                  </div>
                </div>

                {(detail.tg_clearance?.stale_reason || detail.summary.stale > 0) && (
                  <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2 text-[11px] space-y-1">
                    {detail.tg_clearance?.stale_reason && (
                      <div><span className="font-semibold">Stale TG clearance:</span> {detail.tg_clearance.stale_reason}</div>
                    )}
                    {detail.summary.stale > 0 && (
                      <div><span className="font-semibold">{detail.summary.stale} subject clearance(s)</span> marked stale after source data changes.</div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="bg-slate-50 rounded-lg px-3 py-2">
                    <div className="text-[9px] uppercase tracking-wide text-slate-500">ERP attendance</div>
                    <div className="text-sm font-semibold text-slate-900">
                      {detail.tg_record?.effective_pct === null || detail.tg_record?.effective_pct === undefined
                        ? '—' : `${detail.tg_record.effective_pct}%`}
                    </div>
                    <div className="text-[9px] text-slate-400">
                      {detail.tg_record?.erp_attendance_present !== null && detail.tg_record?.erp_attendance_present !== undefined
                        && detail.tg_record?.erp_attendance_total !== null && detail.tg_record?.erp_attendance_total !== undefined
                        ? `${detail.tg_record.erp_attendance_present}/${detail.tg_record.erp_attendance_total}` : 'no totals'}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-lg px-3 py-2">
                    <div className="text-[9px] uppercase tracking-wide text-slate-500">Fees</div>
                    {(() => {
                      const feeRemaining = resolveRemainingFee(
                        detail.tg_record?.fees_cleared,
                        detail.summary.total_dues,
                        detail.tg_record?.sheet_data?.fee_raw
                      );
                      return (
                        <>
                          <div className={`text-sm font-semibold ${
                            detail.tg_record?.fees_cleared === true ? 'text-emerald-700'
                              : detail.tg_record?.fees_cleared === false ? 'text-rose-700' : 'text-slate-900'
                          }`}>
                            {detail.tg_record?.fees_cleared === null || detail.tg_record?.fees_cleared === undefined
                              ? '—'
                              : detail.tg_record.fees_cleared
                              ? 'Cleared (Nil)'
                              : feeRemaining > 0
                              ? `₹${formatInr(feeRemaining)}`
                              : 'Pending'}
                          </div>
                          {detail.tg_record?.fees_cleared === false && feeRemaining > 0 && (
                            <div className="text-[9px] text-rose-600 font-medium">Remaining amount due</div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                  <div className="bg-slate-50 rounded-lg px-3 py-2">
                    <div className="text-[9px] uppercase tracking-wide text-slate-500">Total dues</div>
                    {(() => {
                      const totalRemaining = resolveRemainingFee(
                        detail.tg_record?.fees_cleared,
                        detail.summary.total_dues,
                        detail.tg_record?.sheet_data?.fee_raw
                      );
                      return (
                        <div className={`text-sm font-semibold ${totalRemaining > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                          ₹ {inr(totalRemaining)}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="bg-slate-50 rounded-lg px-3 py-2">
                    <div className="text-[9px] uppercase tracking-wide text-slate-500">Subject rows</div>
                    <div className="text-sm font-semibold text-slate-900">{detail.summary.subjects_total}</div>
                    <div className="text-[9px] text-slate-400">{detail.summary.verified} verified · {detail.summary.forwarded} forwarded</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <section className="border border-slate-200 rounded-lg p-3">
                    <h3 className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-2 flex items-center gap-1">
                      <Users size={12} /> TG record
                    </h3>
                    {detail.tg_record ? (
                      <div className="space-y-1.5 text-[11px]">
                        <div className="flex justify-between"><span className="text-slate-500">Data status</span><DataBadge status={detail.tg_record.data_status} /></div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">PUA Status</span>
                          <span className="font-semibold">
                            {detail.tg_record.pua_cleared === true ? 'Cleared' : detail.tg_record.pua_cleared === false ? 'Not Cleared' : 'Pending'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">No Dues Form</span>
                          <span className="font-semibold">
                            {detail.tg_record.form_submitted === true ? 'Yes' : detail.tg_record.form_submitted === false ? 'No' : 'Pending'}
                          </span>
                        </div>
                        {detail.tg_record.sheet_data?.rgpv_assessment && (
                          <div className="flex justify-between">
                            <span className="text-slate-500">RGPV Assessment</span>
                            <span className="font-medium">
                              {[
                                detail.tg_record.sheet_data.rgpv_assessment.ad701,
                                detail.tg_record.sheet_data.rgpv_assessment.ad702,
                                detail.tg_record.sheet_data.rgpv_assessment.ad703,
                              ].map((v: any) => v ?? '—').join(' / ')}
                            </span>
                          </div>
                        )}
                        {(/7/.test(detail.student.semester_name || '') || detail.tg_record.sheet_data?.source === '7th_sem_tg_sheet' || detail.tg_record.sheet_data?.internship_status) && (
                          <div className="flex justify-between">
                            <span className="text-slate-500">Internship</span>
                            <span className={`font-semibold ${detail.tg_record.sheet_data?.internship_status ? 'text-emerald-700' : 'text-amber-700'}`}>
                              {detail.tg_record.sheet_data?.internship_status || 'Pending'}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between"><span className="text-slate-500">Library</span><span className="font-medium">₹ {inr(detail.tg_record.library_dues)}</span></div>
                        <div className="flex justify-between"><span className="text-slate-500">Hostel</span><span className="font-medium">₹ {inr(detail.tg_record.hostel_dues)}</span></div>
                        <div className="flex justify-between"><span className="text-slate-500">Transport</span><span className="font-medium">₹ {inr(detail.tg_record.transport_dues)}</span></div>
                        <div className="flex justify-between"><span className="text-slate-500">Other</span><span className="font-medium">₹ {inr(detail.tg_record.other_dues)}</span></div>
                        {detail.tg_record.tg_remarks && (
                          <div className="pt-1.5 border-t border-slate-100">
                            <div className="text-[9px] uppercase tracking-wide text-slate-500 font-semibold">TG remarks</div>
                            <div className="text-slate-800 mt-0.5">{detail.tg_record.tg_remarks}</div>
                          </div>
                        )}
                        <div className="text-[9px] text-slate-400 pt-1">Updated {fmtDate(detail.tg_record.updated_at)}</div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400">No TG-owned record exists for this student in the active session.</p>
                    )}
                  </section>

                  <section className="border border-slate-200 rounded-lg p-3">
                    <h3 className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-2 flex items-center gap-1">
                      <ShieldCheck size={12} /> HOD approval
                    </h3>
                    <div className="space-y-1.5 text-[11px]">
                      <div className="flex justify-between"><span className="text-slate-500">Stage</span><StageBadge stage={detail.hod_approval.hod_stage} /></div>
                      <div className="flex justify-between"><span className="text-slate-500">Decided</span><span className="text-slate-800">{fmtDate(detail.hod_approval.decided_at)}</span></div>
                      <div className="flex justify-between"><span className="text-slate-500">Form forwarded</span><span className="text-slate-800">{fmtDate(detail.hod_approval.form_forwarded_at)}</span></div>
                      {detail.hod_approval.remarks && (
                        <div className="pt-1.5 border-t border-slate-100">
                          <div className="text-[9px] uppercase tracking-wide text-slate-500 font-semibold">Remarks</div>
                          <div className="text-slate-800 mt-0.5">{detail.hod_approval.remarks}</div>
                        </div>
                      )}
                      <div className="text-[9px] text-slate-400 pt-1">
                        TG clearance updated {fmtDate(detail.tg_clearance?.updated_at)} · HOD updated {fmtDate(detail.hod_approval.updated_at)}
                      </div>
                    </div>
                  </section>
                </div>

                <section className="border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold flex items-center gap-1">
                      <ShieldCheck size={12} /> HOD decision
                    </h3>
                    <StageBadge stage={hodStage} />
                  </div>

                  {!decisionOpen ? (
                    <p className="text-[11px] text-slate-600">
                      This decision is final ({hodStage.replace(/_/g, ' ')}). HOD decisions are locked once
                      recorded; a returned case reopens only after the TG re-forwards it.
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10px]">
                        {[
                          { label: 'TG verified & forwarded (not stale)', ok: tgForwarded },
                          { label: 'TG data complete', ok: dataComplete },
                          { label: 'Fees cleared', ok: feesCleared },
                          { label: 'Zero outstanding dues', ok: zeroDues },
                          { label: 'Project verified & subjects cleared', ok: subjectsCleared && projectVerifiedOk },
                          ...(isSem7Detail ? [{ label: 'Sem 7 PUA, Form Yes & sheet subjects ready', ok: sem7ChecklistOk }] : []),
                        ].map((req) => (
                          <div
                            key={req.label}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 ${
                              req.ok
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : 'bg-slate-50 border-slate-200 text-slate-500'
                            }`}
                          >
                            {req.ok ? <CheckCircle2 size={11} /> : <XCircle size={11} />} {req.label}
                          </div>
                        ))}
                      </div>

                      {detail.hod_approval.remarks && (
                        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-2.5 py-2 text-[11px]">
                          <span className="font-semibold">Recorded Remark ({hodStage.replace(/_/g, ' ')}): </span>
                          {detail.hod_approval.remarks}
                        </div>
                      )}

                      {decisionError && (
                        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded px-2.5 py-1.5 text-[10px]">
                          {decisionError}
                        </div>
                      )}

                      {!tgForwarded ? (
                        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2.5 text-[11px] flex items-start gap-2">
                          <Clock size={14} className="mt-0.5 shrink-0 text-amber-600" />
                          <div>
                            <span className="font-semibold">
                              {hodStage === 'RETURNED_FOR_CORRECTION'
                                ? 'Returned to TG for correction.'
                                : 'Not Yet Forwarded by TG.'}
                            </span>{' '}
                            {hodStage === 'RETURNED_FOR_CORRECTION'
                              ? 'Decision buttons will unlock again once the TG re-verifies and re-forwards this case to HOD.'
                              : 'Approve clearance, Return to TG, and Reject options unlock only after the TG completes verification and forwards this student to HOD.'}
                          </div>
                        </div>
                      ) : (
                        <>
                          <label className="block text-[10px] font-medium text-slate-600">
                            {hodStage === 'RETURNED_FOR_CORRECTION' ? 'New Remarks (only if rejecting or updating decision)' : 'Remarks (required to reject or return)'}
                          </label>
                          <textarea
                            value={hodRemarks}
                            onChange={(e) => setHodRemarks(e.target.value)}
                            rows={2}
                            maxLength={2000}
                            placeholder="Record the reason for the decision…"
                            className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                          />

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              onClick={() => void runDecision('APPROVE')}
                              disabled={decisionBusy !== null || !canApprove}
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 rounded-lg px-3 py-1.5"
                            >
                              {decisionBusy === 'APPROVE' ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                              Approve clearance
                            </button>
                            <button
                              onClick={() => void runDecision('REJECT')}
                              disabled={decisionBusy !== null}
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 rounded-lg px-3 py-1.5"
                            >
                              {decisionBusy === 'REJECT' ? <Loader2 size={12} className="animate-spin" /> : <XCircle size={12} />}
                              Reject
                            </button>
                            <button
                              onClick={() => void runDecision('RETURN')}
                              disabled={decisionBusy !== null || hodStage === 'RETURNED_FOR_CORRECTION'}
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 rounded-lg px-3 py-1.5"
                            >
                              {decisionBusy === 'RETURN' ? <Loader2 size={12} className="animate-spin" /> : <AlertTriangle size={12} />}
                              {hodStage === 'RETURNED_FOR_CORRECTION' ? 'Returned to TG' : 'Return to TG'}
                            </button>
                            <span className="text-[9px] text-slate-400">
                              Approve unlocks only when every prerequisite is satisfied.
                            </span>
                          </div>
                        </>
                      )}
                    </>
                  )}
                </section>

                <section>
                  <h3 className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1.5">Subject clearance &amp; eligibility</h3>
                  {detail.subjects.length === 0 ? (
                    <div className="text-xs text-slate-400">No subject clearance rows yet.</div>
                  ) : (
                    <div className="border border-slate-200 rounded-lg overflow-x-auto">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 text-slate-500">
                          <tr>
                            <th className="text-left font-medium px-2.5 py-2">Subject</th>
                            <th className="text-left font-medium px-2.5 py-2">Faculty</th>
                            <th className="text-left font-medium px-2.5 py-2">Stage</th>
                            <th className="text-left font-medium px-2.5 py-2">{isSem7Detail ? 'Status' : 'Eligibility'}</th>
                            {isSem7Detail ? (
                              <>
                                <th className="text-center font-medium px-2 py-2 whitespace-nowrap">Assign.</th>
                                <th className="text-center font-medium px-2 py-2 whitespace-nowrap">Labs</th>
                                <th className="text-center font-medium px-2.5 py-2 whitespace-nowrap">Add. Assess</th>
                              </>
                            ) : (
                              <>
                                <th className="text-right font-medium px-2 py-2 whitespace-nowrap">MST I (/28)</th>
                                <th className="text-right font-medium px-2 py-2 whitespace-nowrap">MST II (/42)</th>
                                <th className="text-right font-medium px-2.5 py-2 whitespace-nowrap">Assign.</th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {detail.subjects.map((s) => {
                            const isProj = Boolean(s.sheet_data?.is_major_project || s.subject_code === 'AD706');
                            const projAtt = String(s.sheet_data?.attendance_pa || s.sheet_data?.section || '').trim().toUpperCase();
                            const projSubmitRaw = String(s.sheet_data?.final_submit ?? '').trim();
                            const projSubmitted = Boolean(projSubmitRaw);
                            const s7Assign = s.sem7_assignments_completed ?? s.sheet_data?.assignments_completed ?? s.assignments_completed ?? 0;
                            const s7Labs = s.sem7_labs_completed ?? s.sheet_data?.lab_completed ?? 0;
                            const s7Add = s.sem7_additional_completed ?? 0;
                            const s7Cleared = s.sem7_tg_cleared === true;
                            return (
                              <tr key={s.subject_code} className={s.stale_reason ? 'bg-amber-50/40' : undefined}>
                                <td className="px-2.5 py-2">
                                  <div className="font-medium text-slate-800">{s.subject_code}</div>
                                  <div className="text-slate-400 max-w-[140px] truncate">{s.subject_name}</div>
                                </td>
                                <td className="px-2.5 py-2 text-slate-600 max-w-[115px] truncate">{s.faculty_names ?? '—'}</td>
                                <td className="px-2.5 py-2">
                                  <StageBadge stage={s.faculty_stage} />
                                  {s.stale_reason && <div className="text-[9px] text-amber-700 mt-0.5">stale</div>}
                                </td>
                                <td className="px-2.5 py-2">
                                  {isProj ? (
                                    <span className={`inline-flex items-center rounded-full border font-medium px-2 py-0.5 text-[10px] whitespace-nowrap ${
                                      projSubmitted
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : 'bg-amber-50 text-amber-700 border-amber-200'
                                    }`}>
                                      {projSubmitted ? 'Submit ✓' : 'Pending'}
                                    </span>
                                  ) : isSem7Detail ? (
                                    <span
                                      title={s7Cleared ? 'Assignments 5/5, Labs 10/10 & Add. Assess 5/5' : s.sem7_missing_reasons?.join(', ') || 'Pending'}
                                      className={`inline-flex items-center rounded-full border font-semibold px-2 py-0.5 text-[10px] whitespace-nowrap ${
                                        s7Cleared
                                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                          : 'bg-amber-50 text-amber-700 border-amber-200'
                                      }`}
                                    >
                                      {s7Cleared ? 'Cleared ✓' : 'Pending'}
                                    </span>
                                  ) : (
                                    <span className="text-slate-600">{s.eligibility_status ?? 'not evaluated'}</span>
                                  )}
                                </td>
                                {isProj ? (
                                  <td colSpan={3} className="px-2.5 py-2 text-right">
                                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${
                                        projAtt === 'P'
                                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                          : projAtt === 'A'
                                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                                          : 'bg-slate-50 text-slate-500 border-slate-200'
                                      }`}>
                                        Att: {projAtt === 'P' ? 'Present (P)' : projAtt === 'A' ? 'Absent (A)' : (projAtt || 'Not Marked')}
                                      </span>
                                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${
                                        projSubmitted
                                          ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                          : 'bg-amber-50 text-amber-800 border-amber-200'
                                      }`}>
                                        {projSubmitted ? projSubmitRaw : 'Pending'}
                                      </span>
                                    </div>
                                  </td>
                                ) : isSem7Detail ? (
                                  <>
                                    <td className="px-2 py-2 text-center font-semibold whitespace-nowrap">
                                      <span className={s7Assign >= 5 ? 'text-emerald-700' : 'text-slate-700'}>{s7Assign}/5</span>
                                    </td>
                                    <td className="px-2 py-2 text-center font-semibold whitespace-nowrap">
                                      <span className={s7Labs >= 10 ? 'text-emerald-700' : 'text-slate-700'}>{s7Labs}/10</span>
                                    </td>
                                    <td className="px-2.5 py-2 text-center font-semibold whitespace-nowrap">
                                      <span className={s7Add >= 5 ? 'text-emerald-700' : 'text-amber-700'}>{s7Add}/5</span>
                                    </td>
                                  </>
                                ) : (
                                  <>
                                    <td className="px-2 py-2 text-right text-slate-700 whitespace-nowrap">
                                      {s.sheet_data?.mst_1?.total_28 !== null && s.sheet_data?.mst_1?.total_28 !== undefined ? `${s.sheet_data.mst_1.total_28}/28` : '—'}
                                    </td>
                                    <td className="px-2 py-2 text-right text-slate-700 whitespace-nowrap">
                                      {s.sheet_data?.mst_2?.total_42 !== null && s.sheet_data?.mst_2?.total_42 !== undefined ? `${s.sheet_data.mst_2.total_42}/42` : '—'}
                                    </td>
                                    <td className="px-2.5 py-2 text-right text-slate-700 whitespace-nowrap">
                                      {s.assignments_completed === null || s.assignments_required === null
                                        ? '—' : `${s.assignments_completed}/${s.assignments_required}`}
                                    </td>
                                  </>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section>
                  <h3 className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1.5">Approval action ledger</h3>
                  {detail.approval_actions.length === 0 ? (
                    <div className="text-[11px] text-slate-400">No workflow actions recorded for this student yet.</div>
                  ) : (
                    <div className="space-y-1.5">
                      {detail.approval_actions.map((a) => (
                        <div key={a.id} className="border border-slate-200 rounded-lg px-3 py-2 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-800">{a.action}</span>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-600">{a.record_type}</span>
                              <span className="text-[9px] uppercase tracking-wide text-slate-500 border border-slate-200 rounded px-1 py-0.5">{a.actor_role}</span>
                            </div>
                            <span className="text-[10px] text-slate-400">{fmtDate(a.created_at)}</span>
                          </div>
                          <div className="text-[10px] text-slate-500 mt-1">
                            {a.entry_stage ?? '—'} → {a.exit_stage ?? '—'}
                            {a.actor_name ? ` · by ${a.actor_name}` : ''}
                            {a.reason ? ` · ${a.reason}` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* Bulk Approve Confirmation Modal */}
      {bulkTargetIds && bulkTargetIds.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-2xs">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                <span className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
                  <ShieldCheck size={17} />
                </span>
                Approve {bulkTargetIds.length} Student{bulkTargetIds.length === 1 ? '' : 's'} at Once
              </div>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setBulkTargetIds(null)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              This will mark HOD clearance as <strong className="text-emerald-700">Approved ✓</strong> for{' '}
              <strong>{bulkTargetIds.length} verified &amp; forwarded student(s)</strong>, notify them live, and
              batch-write <strong className="font-mono">Approved</strong> into the Google Sheet&apos;s{' '}
              <strong>HOD Approvals</strong> column.
            </p>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Optional HOD Remarks</label>
              <input
                type="text"
                value={bulkRemarks}
                onChange={(e) => setBulkRemarks(e.target.value)}
                maxLength={500}
                placeholder="e.g. Bulk approved after TG verification"
                className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setBulkTargetIds(null)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-300 rounded-lg px-3.5 py-2"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void runBulkApprove()}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 rounded-lg px-4 py-2 shadow-2xs"
              >
                {bulkBusy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                {bulkBusy ? 'Approving & Syncing Sheet…' : `Confirm Approve (${bulkTargetIds.length})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default HodStudentsPage;
