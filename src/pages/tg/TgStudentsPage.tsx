import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, Award, BookOpen, CheckCircle2, ChevronRight, Clock,
  FileCheck, FileSpreadsheet, FileText, GraduationCap, Loader2, RefreshCw,
  Save, Search, ShieldCheck, Users, Wallet, X, XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import { formatInr, resolveRemainingFee } from '../../utils/format';

/* TG student roster — real TG-owned records + per-student clearance detail. */

interface TgStudent {
  id: string;
  enrollment_number: string;
  full_name: string;
  section_id: string;
  section_name: string;
  erp_attendance_total: number | null;
  erp_attendance_present: number | null;
  erp_attendance_pct: number | null;
  fees_cleared: boolean | null;
  library_dues: number | null;
  hostel_dues: number | null;
  transport_dues: number | null;
  other_dues: number | null;
  total_dues: number;
  certificates_verified?: boolean;
  project_verified?: boolean;
  pua_cleared?: boolean | null;
  form_submitted?: boolean | null;
  semester_number?: number | null;
  semester_name?: string | null;
  sheet_data?: any;
  total_subjects?: number;
  cleared_subjects?: number;
  all_subjects_cleared?: boolean;
  tg_remarks: string | null;
  data_status: 'COMPLETE' | 'PARTIAL' | 'MISSING';
  tg_stage: string;
  tg_stale_reason: string | null;
  updated_at: string | null;
}

interface RosterResponse {
  students: TgStudent[];
  min_attendance_pct?: number;
  summary: {
    total: number;
    complete: number;
    partial: number;
    missing: number;
    outstanding: number;
    fees_cleared: number;
  };
}

interface DetailResponse {
  student: {
    id: string;
    enrollment_number: string;
    full_name: string;
    email: string | null;
    section_id: string;
    section_name: string;
    semester_name: string;
    session_name: string;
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
    certificates_verified?: boolean | null;
    project_verified?: boolean | null;
    pua_cleared?: boolean | null;
    form_submitted?: boolean | null;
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
  subjects: Array<{
    subject_code: string;
    subject_name: string;
    faculty_stage: string;
    verified_at: string | null;
    stale_reason: string | null;
    remarks?: string | null;
    eligibility_status: string | null;
    attendance_pct: string | number | null;
    mst_final_marks: string | number | null;
    assignments_completed: number | null;
    assignments_required: number | null;
    faculty_names?: string | null;
    sheet_data?: any;
  }>;
  summary: {
    subjects_total: number;
    subjects_cleared: number;
    all_subjects_cleared: boolean;
    faculty_forwarded: number;
    faculty_verified: number;
    subject_stale: number;
    eligible: number;
    not_eligible: number;
    data_pending: number;
    not_evaluated: number;
  };
}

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
};

function StageBadge({ stage }: { stage: string }) {
  return (
    <span className={`inline-flex items-center rounded-full border font-medium px-2 py-0.5 text-[10px] ${STAGE_META[stage] ?? STAGE_META.NOT_STARTED}`}>
      {stage.replace(/_/g, ' ')}
    </span>
  );
}

function money(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function inr(value: number): string {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value);
}

function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

const StatTile: React.FC<{ label: string; value: React.ReactNode; tone?: string }> = ({ label, value, tone }) => (
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-2xs">
    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
    <div className={`text-xl font-semibold leading-tight mt-0.5 ${tone ?? 'text-slate-900'}`}>{value}</div>
  </div>
);

export const TgStudentsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [data, setData] = useState<RosterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [dataFilter, setDataFilter] = useState('');
  const [duesFilter, setDuesFilter] = useState('');
  const [facultyFilter, setFacultyFilter] = useState('');

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // TG Checklist interactive states
  const [chkProject, setChkProject] = useState(false);
  const [chkPua, setChkPua] = useState(true);
  const [chkFormSubmitted, setChkFormSubmitted] = useState(true);
  const [chkFees, setChkFees] = useState(true);
  const [chkDues, setChkDues] = useState(true);
  const [savingChecklist, setSavingChecklist] = useState(false);
  const [togglingFormId, setTogglingFormId] = useState<string | null>(null);

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('q', search.trim());
      if (dataFilter) qs.set('data', dataFilter);
      if (duesFilter) qs.set('dues', duesFilter);
      if (forceRefresh) qs.set('refresh', '1');
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      setData(await api.get<RosterResponse>(`/api/tg/students${suffix}`));
    } catch (err: any) {
      setError(err?.message || 'Could not load the TG roster.');
    } finally {
      setLoading(false);
    }
  }, [search, dataFilter, duesFilter]);

  useEffect(() => {
    const timer = setTimeout(() => { void load(); }, 250);
    return () => clearTimeout(timer);
  }, [load]);

  const openDetail = useCallback(async (id: string) => {
    setDetailId(id);
    setDetail(null);
    setDetailLoading(true);
    setActionError(null);
    try {
      const loaded = await api.get<DetailResponse>(`/api/tg/students/${id}`);
      setDetail(loaded);
      setRemarks('');
      setChkProject(!!loaded.tg_record?.project_verified);
      setChkPua(loaded.tg_record?.pua_cleared === true);
      setChkFormSubmitted(loaded.tg_record?.form_submitted === true);
      setChkFees(loaded.tg_record?.fees_cleared === true);
      setChkDues(!!loaded.tg_record && loaded.tg_record.fees_cleared === true && (loaded.tg_record.total_dues ?? 0) === 0);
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
    if (searchParams.has('studentId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('studentId');
      setSearchParams(next, { replace: true });
    }
  };

  const toggleFormSubmitted = async (student: TgStudent, e: React.MouseEvent) => {
    e.stopPropagation();
    const nextVal = !(student.form_submitted === true);
    setTogglingFormId(student.id);
    setError(null);
    try {
      const res: any = await api.post(`/api/tg/students/${student.id}/checklist`, { form_submitted: nextVal });
      const sheetMsg = res?.sheet_sync?.ok
        ? ` (${res.sheet_sync.message})`
        : res?.sheet_sync?.message
        ? ` (Sheet: ${res.sheet_sync.message})`
        : '';
      setNotice(`${student.enrollment_number}: No Dues Form marked ${nextVal ? 'Yes' : 'No'}.${sheetMsg}`);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not update No Dues Form status.');
    } finally {
      setTogglingFormId(null);
    }
  };

  const saveChecklist = async () => {
    if (!detail) return;
    setSavingChecklist(true);
    setActionError(null);
    try {
      const res: any = await api.post(`/api/tg/students/${detail.student.id}/checklist`, {
        project_verified: chkProject,
        pua_cleared: chkPua,
        form_submitted: chkFormSubmitted,
        fees_cleared: chkFees,
        dues_cleared: chkDues,
        tg_remarks: remarks || undefined,
      });
      const sheetMsg = res?.sheet_sync?.ok
        ? ` (${res.sheet_sync.message})`
        : res?.sheet_sync?.message
        ? ` (Sheet: ${res.sheet_sync.message})`
        : '';
      setNotice(`TG Checklist updated for ${detail.student.enrollment_number}.${sheetMsg}`);
      await load();
      const refreshed = await api.get<DetailResponse>(`/api/tg/students/${detail.student.id}`);
      setDetail(refreshed);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to update TG checklist.');
    } finally {
      setSavingChecklist(false);
    }
  };

  const runAction = async (action: 'VERIFY' | 'FORWARD' | 'RETURN' | 'BLOCK') => {
    if (!detail) return;
    setActionError(null);
    setNotice(null);
    if ((action === 'RETURN' || action === 'BLOCK') && !remarks.trim()) {
      setActionError(`Remarks are required when choosing ${action}.`);
      return;
    }
    setActionBusy(action);
    try {
      await api.post(`/api/clearance/tg/students/${detail.student.id}/action`, {
        action,
        remarks: remarks.trim() || undefined,
      });
      setNotice(
        action === 'FORWARD'
          ? `No-dues clearance form FORWARDED TO HOD for ${detail.student.enrollment_number}!`
          : `TG clearance ${action.toLowerCase()} recorded for ${detail.student.enrollment_number}.`
      );
      await load();
      const refreshed = await api.get<DetailResponse>(`/api/tg/students/${detail.student.id}`);
      setDetail(refreshed);
      setRemarks('');
    } catch (err: any) {
      setActionError(err?.message || 'The TG action failed.');
    } finally {
      setActionBusy(null);
    }
  };

  // Conditions for TG Workflow Actions
  const stage = detail?.tg_clearance?.tg_stage ?? 'NOT_STARTED';
  const subjectsTotal = detail?.summary.subjects_total ?? 0;
  const subjectsClearedCount = detail?.summary.subjects_cleared ?? 0;
  const allSubjectsCleared = subjectsTotal > 0 && subjectsClearedCount === subjectsTotal;

  const dataComplete = detail?.tg_record?.data_status === 'COMPLETE';
  const feesCleared = detail?.tg_record?.fees_cleared === true;
  const zeroDues = !!detail?.tg_record && (detail.tg_record.total_dues ?? 0) === 0;
  const projVerified = !!detail?.tg_record?.project_verified;

  const isSem7 = /7/.test(detail?.student?.semester_name || '');

  const canForward =
    stage === 'VERIFIED'
    && !detail?.tg_clearance?.stale_reason
    && feesCleared
    && zeroDues
    && dataComplete
    && (isSem7 || (allSubjectsCleared && projVerified));

  const canVerify =
    stage !== 'BLOCKED'
    && stage !== 'FORWARDED'
    && !(stage === 'VERIFIED' && !detail?.tg_clearance?.stale_reason)
    && dataComplete;

  // Filter students by faculty status if selected
  const displayedStudents = (data?.students ?? []).filter((s) => {
    if (facultyFilter === 'CLEARED') return s.all_subjects_cleared;
    if (facultyFilter === 'PENDING') return !s.all_subjects_cleared;
    return true;
  });

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/tg" className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800">
            <ArrowLeft size={12} /> TG workspace
          </Link>
          <h1 className="text-lg font-semibold text-slate-900 mt-1 flex items-center gap-2">
            <Users size={20} className="text-blue-600" />
            Teacher Guardian (TG) Students & Clearances
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Subject clearance gatekeeper, projects, PUA, ERP attendance & HOD forwarding
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={async () => {
              const targetSem = data?.students.some((s) => s.semester_number === 7) ? 7 : 5;
              setActionBusy(null);
              setError(null);
              setNotice(null);
              setLoading(true);
              try {
                const out: any = await api.post('/api/excel/google-sync', { semester: targetSem });
                setNotice(`Synced Sem ${targetSem} Google Sheet (${out.studentsUpdated ?? 0} students, ${out.tgRecordsUpdated ?? 0} TG records).`);
                await load();
              } catch (err: any) {
                setError(err?.message || 'Google Sheet sync failed.');
                setLoading(false);
              }
            }}
            disabled={loading}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 rounded-lg px-3 py-2 shadow-2xs"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Sync Live Sheet
          </button>
          <Link
            to="/tg/excel"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3 py-2 shadow-2xs"
          >
            <FileSpreadsheet size={14} className="text-emerald-600" /> TG Excel Sync
          </Link>
          <button
            onClick={() => void load(true)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3 py-2 shadow-2xs"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-4 py-3 text-xs">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {error}
          <button className="ml-auto text-rose-500 font-semibold" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-4 py-3 text-xs">
          <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> {notice}
          <button className="ml-auto text-emerald-500 font-semibold" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}

      {/* KPI Tiles */}
      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <StatTile label="Assigned Students" value={data.summary.total} />
          <StatTile
            label="Ready for TG"
            value={data.students.filter((s) => s.all_subjects_cleared).length}
            tone="text-emerald-700"
          />
          <StatTile
            label="Awaiting Faculty"
            value={data.students.filter((s) => !s.all_subjects_cleared).length}
            tone="text-amber-700"
          />
          <StatTile label="TG Complete" value={data.summary.complete} tone="text-emerald-700" />
          <StatTile label="Fees Cleared" value={data.summary.fees_cleared} tone="text-blue-700" />
          <StatTile label="Outstanding Dues" value={data.summary.outstanding} tone="text-rose-700" />
        </div>
      )}

      {/* Toolbar & Student Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search enrollment number or name…"
              className="w-full text-xs border border-slate-300 rounded-lg pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>

          {/* Faculty Gate Filter */}
          <select
            value={facultyFilter}
            onChange={(e) => setFacultyFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">All Faculty Clearances</option>
            <option value="CLEARED">Ready for TG (All Subjects Cleared)</option>
            <option value="PENDING">Awaiting Faculty (Clearances Pending)</option>
          </select>

          <select
            value={dataFilter}
            onChange={(e) => setDataFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">All Data States</option>
            <option value="COMPLETE">Complete</option>
            <option value="PARTIAL">Partial</option>
            <option value="MISSING">Missing</option>
          </select>

          <select
            value={duesFilter}
            onChange={(e) => setDuesFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">All Dues States</option>
            <option value="OUTSTANDING">Outstanding dues</option>
            <option value="CLEARED">Dues cleared</option>
          </select>

          <button
            onClick={() => void load()}
            className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 px-2 py-1.5 border border-slate-200 rounded-lg bg-white"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Reload
          </button>
        </div>

        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 text-xs text-slate-500 py-16">
            <Loader2 size={16} className="animate-spin" /> Loading TG roster…
          </div>
        ) : displayedStudents.length === 0 ? (
          <div className="py-16 text-center">
            <Users size={24} className="mx-auto text-slate-300" />
            <p className="text-xs text-slate-500 mt-2">No students match the current filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-left font-semibold px-4 py-2.5">Enrollment</th>
                  <th className="text-left font-semibold px-4 py-2.5">Student Name</th>
                  <th className="text-left font-semibold px-3 py-2.5">Sec</th>
                  <th className="text-center font-semibold px-3 py-2.5 bg-blue-50/40 text-blue-900">
                    Faculty Gate (All Subjects)
                  </th>
                  <th className="text-center font-semibold px-3 py-2.5">Projects</th>
                  <th className="text-center font-semibold px-3 py-2.5">PUA (PUT)</th>
                  <th className="text-center font-semibold px-3 py-2.5">Form Sub.</th>
                  <th className="text-right font-semibold px-3 py-2.5">Total Att.</th>
                  <th className="text-center font-semibold px-3 py-2.5">Fees</th>
                  <th className="text-right font-semibold px-3 py-2.5">Total Dues</th>
                  <th className="text-left font-semibold px-3 py-2.5">TG Stage</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedStudents.map((s) => (
                  <tr
                    key={s.id}
                    className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                    onClick={() => void openDetail(s.id)}
                  >
                    <td className="px-4 py-2.5 font-medium text-slate-800 whitespace-nowrap">{s.enrollment_number}</td>
                    <td className="px-4 py-2.5 text-slate-700 max-w-[170px] truncate">{s.full_name}</td>
                    <td className="px-3 py-2.5 text-slate-500 font-medium">{s.section_name}</td>

                    {/* Faculty Gate Column: 4/4 Cleared vs Pending */}
                    <td className="px-3 py-2.5 text-center">
                      {s.all_subjects_cleared ? (
                        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <CheckCircle2 size={11} className="text-emerald-600" />
                          {s.cleared_subjects ?? 4}/{s.total_subjects ?? 4} Cleared
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                          <Clock size={11} className="text-amber-600" />
                          {s.cleared_subjects ?? 0}/{s.total_subjects ?? 4} Cleared
                        </span>
                      )}
                    </td>

                    {/* TG Criteria 1: Projects */}
                    <td className="px-3 py-2.5 text-center">
                      {s.project_verified ? (
                        <span className="text-emerald-700 font-semibold text-[10px] inline-flex items-center gap-1">
                          <CheckCircle2 size={11} /> Verified
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[10px]">Pending</span>
                      )}
                    </td>

                    {/* TG Criteria 3: PUA (Col 8) */}
                    <td className="px-3 py-2.5 text-center">
                      {s.pua_cleared === true ? (
                        <span className="text-emerald-700 font-semibold text-[10px] inline-flex items-center gap-1">
                          <CheckCircle2 size={11} /> Cleared
                        </span>
                      ) : s.pua_cleared === false ? (
                        <span className="text-rose-700 font-semibold text-[10px]">Not Cleared</span>
                      ) : (
                        <span className="text-amber-700 font-semibold text-[10px]">Pending</span>
                      )}
                    </td>

                    {/* TG Criteria 4: Form Submitted (Col 9) */}
                    <td className="px-3 py-2.5 text-center">
                      <button
                        type="button"
                        onClick={(e) => void toggleFormSubmitted(s, e)}
                        disabled={togglingFormId === s.id}
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border transition-colors ${
                          s.form_submitted === true
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            : s.form_submitted === false
                            ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                            : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                        }`}
                      >
                        {togglingFormId === s.id ? 'Saving…' : s.form_submitted === true ? 'Yes ✓' : s.form_submitted === false ? 'No' : 'Mark Yes'}
                      </button>
                    </td>

                    {/* Total / ERP Attendance */}
                    <td className="px-3 py-2.5 text-right font-medium text-slate-700">
                      {s.erp_attendance_present !== null && s.erp_attendance_present !== undefined ? (
                        <>
                          <span className="font-semibold text-slate-900">
                            {s.erp_attendance_present}{s.erp_attendance_total ? `/${s.erp_attendance_total}` : ''}
                          </span>
                          {s.erp_attendance_pct !== null && (
                            <span className="text-[10px] text-slate-400 ml-1">({s.erp_attendance_pct}%)</span>
                          )}
                        </>
                      ) : (
                        s.erp_attendance_pct === null ? '—' : `${s.erp_attendance_pct}%`
                      )}
                    </td>

                    {/* Fees */}
                    <td className="px-3 py-2.5 text-center">
                      {(() => {
                        const feeDue = resolveRemainingFee(s.fees_cleared, s.total_dues, s.sheet_data?.fee_raw);
                        if (s.fees_cleared === null) return <span className="text-slate-400">—</span>;
                        if (s.fees_cleared) return <span className="text-emerald-700 font-semibold text-[10px]">Cleared</span>;
                        if (feeDue > 0) return <span className="text-rose-700 font-bold text-[10px]">₹{formatInr(feeDue)}</span>;
                        return <span className="text-rose-700 font-semibold text-[10px]">Pending</span>;
                      })()}
                    </td>

                    {/* Total Dues */}
                    <td className={`px-3 py-2.5 text-right font-semibold ${resolveRemainingFee(s.fees_cleared, s.total_dues, s.sheet_data?.fee_raw) > 0 ? 'text-rose-700' : 'text-slate-700'}`}>
                      ₹ {inr(resolveRemainingFee(s.fees_cleared, s.total_dues, s.sheet_data?.fee_raw))}
                    </td>

                    {/* TG Stage */}
                    <td className="px-3 py-2.5">
                      <StageBadge stage={s.tg_stage} />
                    </td>

                    <td className="px-2 py-2.5 text-slate-300"><ChevronRight size={14} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-[10px] text-slate-400">
        TG Pipeline Rule: Students unlock for TG Forward to HOD only when 100% of subject faculties have verified their subject clearances, and project and dues criteria are fulfilled.
      </p>

      {/* ---------------------------------------------------- TG DETAIL DRAWER --- */}
      {detailId && (
        <div className="fixed inset-0 z-40">
          <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-2xs" onClick={closeDetail} />
          <aside className="absolute right-0 top-0 h-full w-full max-w-xl bg-white shadow-2xl overflow-y-auto flex flex-col">
            {/* Drawer Header */}
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between">
              <div>
                <div className="text-base font-bold text-slate-900">{detail?.student.full_name ?? 'Student detail'}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {detail
                    ? `${detail.student.enrollment_number} · Section ${detail.student.section_name} · ${detail.student.semester_name}`
                    : 'Loading student…'}
                </div>
              </div>
              <button
                onClick={closeDetail}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-slate-100"
                aria-label="Close detail"
              >
                <X size={20} />
              </button>
            </div>

            {/* Drawer Content */}
            {detailLoading || !detail ? (
              <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-500 py-20">
                <Loader2 size={18} className="animate-spin text-blue-600" /> Loading student record…
              </div>
            ) : (
              <div className="p-5 space-y-4">
                {/* Status Badges */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-slate-500 font-semibold uppercase">TG Stage:</span>
                    <StageBadge stage={detail.tg_clearance?.tg_stage ?? 'NOT_STARTED'} />
                  </div>
                  <DataBadge status={detail.tg_record?.data_status ?? 'MISSING'} />
                </div>

                {detail.tg_clearance?.stale_reason && (
                  <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3 text-xs flex items-start gap-2">
                    <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                    <div>
                      <span className="font-bold">Stale clearance notice:</span> {detail.tg_clearance.stale_reason}
                    </div>
                  </div>
                )}

                {/* ----------------- SECTION 1: FACULTY CLEARANCE GATE ----------------- */}
                <div className="border border-slate-200 rounded-xl p-3.5 bg-white shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <GraduationCap size={15} className="text-blue-600" />
                      1. Subject Clearances Gate ({subjectsClearedCount} / {subjectsTotal} Cleared)
                    </div>
                    {allSubjectsCleared ? (
                      <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                        ✓ All Subjects Cleared
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                        ⏳ {subjectsTotal - subjectsClearedCount} Pending
                      </span>
                    )}
                  </div>

                  {isSem7 ? (
                    <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-2.5 text-xs text-blue-900 flex items-start gap-2">
                      <CheckCircle2 size={15} className="text-blue-600 mt-0.5 shrink-0" />
                      <div>
                        <strong>7th Sem Single-TG Mode:</strong> Subject marks are synced directly from Google Sheets. As the 7th Sem TG, you can verify and forward directly to HOD without waiting for separate faculty approvals.
                      </div>
                    </div>
                  ) : allSubjectsCleared ? (
                    <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-2.5 text-xs text-emerald-900 flex items-start gap-2">
                      <CheckCircle2 size={15} className="text-emerald-600 mt-0.5 shrink-0" />
                      <div>
                        <strong>Criteria Satisfied:</strong> All {subjectsTotal} subject faculties have verified their subject clearances. This student is unlocked for TG verification & forwarding to HOD!
                      </div>
                    </div>
                  ) : (
                    <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-2.5 text-xs text-amber-900 flex items-start gap-2">
                      <Clock size={15} className="text-amber-600 mt-0.5 shrink-0" />
                      <div>
                        <strong>Gate Active:</strong> {subjectsTotal - subjectsClearedCount} subject clearance(s) are still pending faculty verification. The TG cannot forward to HOD until 100% of subject faculties clear this student.
                      </div>
                    </div>
                  )}

                  {/* Subject List */}
                  <div className="border border-slate-200 rounded-lg overflow-hidden text-[11px]">
                    <table className="w-full">
                      <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="text-left px-3 py-2">Subject</th>
                          <th className="text-left px-2 py-2">Faculty</th>
                          <th className="text-center px-2 py-2">Stage</th>
                          <th className="text-right px-2 py-2">MST I (/28)</th>
                          <th className="text-right px-3 py-2">MST II (/42)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detail.subjects.map((sub) => {
                          const isCleared = ['VERIFIED', 'FORWARDED'].includes(sub.faculty_stage);
                          return (
                            <tr key={sub.subject_code} className={isCleared ? 'bg-white' : 'bg-amber-50/30'}>
                              <td className="px-3 py-2 font-medium text-slate-800">
                                {sub.subject_code}
                                <span className="block text-[9px] text-slate-400 font-normal truncate max-w-[140px]">{sub.subject_name}</span>
                              </td>
                              <td className="px-2 py-2 text-slate-600 text-[10px] max-w-[100px] truncate">{sub.faculty_names ?? 'Assigned Faculty'}</td>
                              <td className="px-2 py-2 text-center">
                                <StageBadge stage={sub.faculty_stage} />
                              </td>
                              <td className="px-2 py-2 text-right font-bold text-slate-800">
                                {sub.sheet_data?.mst_1?.total_28 !== null && sub.sheet_data?.mst_1?.total_28 !== undefined ? `${sub.sheet_data.mst_1.total_28}/28` : '—'}
                              </td>
                              <td className="px-3 py-2 text-right font-bold text-slate-800">
                                {sub.sheet_data?.mst_2?.total_42 !== null && sub.sheet_data?.mst_2?.total_42 !== undefined ? `${sub.sheet_data.mst_2.total_42}/42` : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* ----------------- SECTION 2: TG VERIFICATION CHECKLIST ----------------- */}
                <div className="border border-slate-200 rounded-xl p-3.5 bg-white shadow-2xs space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <FileCheck size={15} className="text-emerald-600" />
                      2. Teacher Guardian (TG) Criteria Checklist
                    </div>
                    <span className="text-[10px] text-slate-400">Verified by assigned TG</span>
                  </div>

                  <div className="space-y-2 text-xs">
                    {/* Item 1: Projects Submission & Guide Sign-off */}
                    <label className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all ${
                      chkProject ? 'bg-emerald-50/80 border-emerald-300' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    }`}>
                      <input
                        type="checkbox"
                        checked={chkProject}
                        onChange={(e) => setChkProject(e.target.checked)}
                        className="mt-0.5 rounded text-blue-600 focus:ring-blue-500"
                      />
                      <div>
                        <div className="font-semibold text-slate-800">Project Assessment & Guide Approval</div>
                        <div className="text-[10px] text-slate-500">
                          Minor / Major project report, synopsis, PPT and project guide clearance are completed.
                        </div>
                      </div>
                    </label>

                    {/* Item 3: Pre University Assessment (PUA / PUT) */}
                    <label className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all ${
                      chkPua ? 'bg-emerald-50/80 border-emerald-300' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    }`}>
                      <input
                        type="checkbox"
                        checked={chkPua}
                        onChange={(e) => setChkPua(e.target.checked)}
                        className="mt-0.5 rounded text-blue-600 focus:ring-blue-500"
                      />
                      <div>
                        <div className="font-semibold text-slate-800">Pre University Assessment (PUA / PUT) Cleared</div>
                        <div className="text-[10px] text-slate-500">
                          Pre-university theory assessment cleared as recorded in the TG master sheet.
                        </div>
                      </div>
                    </label>

                    {/* Item 4: Hardcopy No Dues Form Submitted */}
                    <label className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all ${
                      chkFormSubmitted ? 'bg-emerald-50/80 border-emerald-300' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    }`}>
                      <input
                        type="checkbox"
                        checked={chkFormSubmitted}
                        onChange={(e) => setChkFormSubmitted(e.target.checked)}
                        className="mt-0.5 rounded text-blue-600 focus:ring-blue-500"
                      />
                      <div>
                        <div className="font-semibold text-slate-800">No Dues Form Submitted (Yes/No)</div>
                        <div className="text-[10px] text-slate-500">
                          Physical signed clearance form received and verified by Teacher Guardian.
                        </div>
                      </div>
                    </label>

                    {/* Item 5: Total / ERP Attendance */}
                    <div className="p-2.5 rounded-lg border bg-slate-50 border-slate-200 flex items-center justify-between">
                      <div>
                        <div className="font-semibold text-slate-800">Institutional Total Attendance</div>
                        <div className="text-[10px] text-slate-500">
                          {detail.tg_record?.sheet_data?.syllabus_attendance !== null && detail.tg_record?.sheet_data?.syllabus_attendance !== undefined
                            ? `Syllabus: ${detail.tg_record.sheet_data.syllabus_attendance}${detail.tg_record.sheet_data.double_attendance ? ` · Double: ${detail.tg_record.sheet_data.double_attendance}` : ''} · App: ${detail.tg_record.sheet_data.application_attendance ?? 0}${detail.tg_record.erp_attendance_total ? ` (Max ${detail.tg_record.erp_attendance_total})` : ''}`
                            : `Recorded across the semester (Standard: ≥ ${data?.min_attendance_pct ?? 75}%)`}
                        </div>
                        {(detail.tg_record?.sheet_data?.super50_attendance !== null && detail.tg_record?.sheet_data?.super50_attendance !== undefined) || detail.tg_record?.sheet_data?.approved_internship ? (
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {detail.tg_record.sheet_data.super50_attendance !== null && detail.tg_record.sheet_data.super50_attendance !== undefined ? `Super 50: ${detail.tg_record.sheet_data.super50_attendance}` : ''}
                            {detail.tg_record.sheet_data.super50_attendance !== null && detail.tg_record.sheet_data.super50_attendance !== undefined && detail.tg_record.sheet_data.approved_internship ? ' · ' : ''}
                            {detail.tg_record.sheet_data.approved_internship ? `Approved: ${detail.tg_record.sheet_data.approved_internship}` : ''}
                          </div>
                        ) : null}
                      </div>
                      <div className="text-right">
                        <span className="text-sm font-bold text-slate-900">
                          {detail.tg_record?.erp_attendance_present !== null && detail.tg_record?.erp_attendance_present !== undefined
                            ? `${detail.tg_record.erp_attendance_present}${detail.tg_record.erp_attendance_total ? ` / ${detail.tg_record.erp_attendance_total}` : ''}`
                            : (detail.tg_record?.effective_pct !== null && detail.tg_record?.effective_pct !== undefined ? `${detail.tg_record.effective_pct}%` : '—')}
                        </span>
                        <span className={`block text-[9px] font-bold uppercase ${
                          (detail.tg_record?.effective_pct ?? 0) >= (data?.min_attendance_pct ?? 75) ? 'text-emerald-700' : 'text-amber-700'
                        }`}>
                          {detail.tg_record?.effective_pct !== null && detail.tg_record?.effective_pct !== undefined
                            ? `${detail.tg_record.effective_pct}% · ${(detail.tg_record.effective_pct >= (data?.min_attendance_pct ?? 75)) ? 'Standard Met' : `Below ${data?.min_attendance_pct ?? 75}%`}`
                            : 'Pending'}
                        </span>
                      </div>
                    </div>

                    {/* RGPV / PUA Assessment Test Marks Breakdown (Sem 5 & Sem 7) */}
                    {detail.tg_record?.sheet_data?.rgpv_assessment && (() => {
                      const rgpv = detail.tg_record!.sheet_data.rgpv_assessment;
                      const isSem5Pua = rgpv.ad501 !== undefined || rgpv.ad502 !== undefined || rgpv.ad503 !== undefined || rgpv.ad504 !== undefined;
                      const puaSubs = isSem5Pua
                        ? [
                            { code: 'AD-501', val: rgpv.ad501 },
                            { code: 'AD-502', val: rgpv.ad502 },
                            { code: 'AD-503', val: rgpv.ad503 },
                            { code: 'AD-504', val: rgpv.ad504 },
                          ]
                        : [
                            { code: 'AD-701', val: rgpv.ad701 },
                            { code: 'AD-702', val: rgpv.ad702 },
                            { code: 'AD-703', val: rgpv.ad703 },
                          ];
                      return (
                        <div className="p-2.5 rounded-lg border bg-indigo-50/50 border-indigo-200 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] font-bold text-indigo-950">
                            <span>Pre-University Assessment (PUA) Marks</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] border ${
                              rgpv.status?.toLowerCase() === 'cleared'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}>
                              {rgpv.status || 'Not Cleared'}
                            </span>
                          </div>
                          <div className={`grid ${isSem5Pua ? 'grid-cols-4' : 'grid-cols-3'} gap-1.5 text-center text-[11px]`}>
                            {puaSubs.map((item) => (
                              <div key={item.code} className="bg-white border border-indigo-100 rounded p-1.5">
                                <span className="text-[9px] text-slate-400 block">{item.code}</span>
                                <strong>{item.val ?? '—'}</strong>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Item 4: Fees & Zero Dues */}
                    <label className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all ${
                      chkFees && chkDues ? 'bg-emerald-50/80 border-emerald-300' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    }`}>
                      <input
                        type="checkbox"
                        checked={chkFees && chkDues}
                        onChange={(e) => {
                          setChkFees(e.target.checked);
                          setChkDues(e.target.checked);
                        }}
                        className="mt-0.5 rounded text-blue-600 focus:ring-blue-500"
                      />
                      <div>
                        <div className="font-semibold text-slate-800">Tuition Fees & Zero Outstanding Dues</div>
                        <div className="text-[10px] text-slate-500">
                          Library, Hostel, Transport, and Accounts dues cleared (Balance: ₹0).
                        </div>
                      </div>
                    </label>
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      onClick={() => void saveChecklist()}
                      disabled={savingChecklist}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded-lg px-3 py-1.5 shadow-2xs"
                    >
                      {savingChecklist ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                      Save TG Checklist
                    </button>
                  </div>
                </div>

                {/* ----------------- SECTION 3: TG DECISION & FORWARD TO HOD ----------------- */}
                <div className="border border-slate-200 rounded-xl p-3.5 bg-white shadow-2xs space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <ShieldCheck size={15} className="text-indigo-600" />
                      3. TG Decision & Forward to HOD
                    </div>
                    <StageBadge stage={stage} />
                  </div>

                  {/* Prerequisites summary check */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[10px]">
                    <div className={`p-2 rounded-lg border flex items-center gap-1.5 ${
                      allSubjectsCleared ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-semibold' : 'bg-amber-50 border-amber-200 text-amber-900'
                    }`}>
                      {allSubjectsCleared ? <CheckCircle2 size={13} className="text-emerald-600" /> : <XCircle size={13} className="text-amber-600" />}
                      All Subjects Cleared ({subjectsClearedCount}/{subjectsTotal})
                    </div>
                    <div className={`p-2 rounded-lg border flex items-center gap-1.5 ${
                      chkProject ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-semibold' : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}>
                      {chkProject ? <CheckCircle2 size={13} className="text-emerald-600" /> : <XCircle size={13} className="text-slate-400" />}
                      Project Work Verified
                    </div>
                    <div className={`p-2 rounded-lg border flex items-center gap-1.5 ${
                      chkFees && chkDues ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-semibold' : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}>
                      {chkFees && chkDues ? <CheckCircle2 size={13} className="text-emerald-600" /> : <XCircle size={13} className="text-slate-400" />}
                      Fees & Dues Cleared (₹0)
                    </div>
                  </div>

                  {detail?.tg_clearance?.remarks && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-2.5 text-xs">
                      <span className="font-semibold">Recorded TG Remark ({stage.replace(/_/g, ' ')}): </span>
                      {detail.tg_clearance.remarks}
                    </div>
                  )}

                  {actionError && (
                    <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-lg p-2.5 text-xs">
                      {actionError}
                    </div>
                  )}

                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                      TG Clearance Remarks (Required to Return or Block)
                    </label>
                    <textarea
                      value={remarks}
                      onChange={(e) => setRemarks(e.target.value)}
                      rows={2}
                      maxLength={2000}
                      placeholder="Enter verification comments or required corrections for the student…"
                      className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {/* Step 3A: Verify TG */}
                    <button
                      onClick={() => void runAction('VERIFY')}
                      disabled={actionBusy !== null || !canVerify}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 rounded-lg px-3 py-2 shadow-2xs"
                    >
                      {actionBusy === 'VERIFY' ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                      Verify TG Clearance
                    </button>

                    {/* Step 3B: Forward to HOD */}
                    <button
                      onClick={() => void runAction('FORWARD')}
                      disabled={actionBusy !== null || !canForward}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-lg px-3.5 py-2 shadow-2xs"
                    >
                      {actionBusy === 'FORWARD' ? <Loader2 size={13} className="animate-spin" /> : <ChevronRight size={13} />}
                      Forward Form to HOD
                    </button>

                    {/* Return for Correction */}
                    <button
                      onClick={() => void runAction('RETURN')}
                      disabled={actionBusy !== null || stage === 'BLOCKED' || stage === 'RETURNED_FOR_CORRECTION'}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 rounded-lg px-3 py-2"
                    >
                      {actionBusy === 'RETURN' ? <Loader2 size={13} className="animate-spin" /> : <XCircle size={13} />}
                      {stage === 'RETURNED_FOR_CORRECTION' ? 'Returned' : 'Return'}
                    </button>

                    {/* Block */}
                    <button
                      onClick={() => void runAction('BLOCK')}
                      disabled={actionBusy !== null || stage === 'BLOCKED' || stage === 'FORWARDED'}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 disabled:text-slate-300 disabled:bg-slate-50 rounded-lg px-3 py-2"
                    >
                      {actionBusy === 'BLOCK' ? <Loader2 size={13} className="animate-spin" /> : <AlertTriangle size={13} />}
                      Block
                    </button>
                  </div>
                </div>

                <div className="pt-2 text-center border-t border-slate-100">
                  <p className="text-[10px] text-slate-400">
                    Source: Live SIS Central Database · Audit ledger active · Forward to HOD notifies student and department
                  </p>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};

export default TgStudentsPage;
