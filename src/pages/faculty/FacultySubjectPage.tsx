import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, Award, Beaker, BookOpen, Calendar,
  CheckCircle2, ChevronRight, Clock, FileSpreadsheet, FileText,
  GraduationCap, Layers, Loader2, RefreshCw, Search, Users, X, XCircle,
} from 'lucide-react';
import { api } from '../../api/client';

export interface SheetDataMST {
  present?: string | null;
  co1?: number | null;
  co2?: number | null;
  co3?: number | null;
  co4?: number | null;
  co5?: number | null;
  total_28?: number | null;
  total_42?: number | null;
  max?: number;
}

export interface SheetDataAttendance {
  th_pct?: number | null;
  pr_pct?: number | null;
  combined_pct?: number | null;
  marks_10?: number | null;
}

export interface SheetDataAssessmentItem {
  name: string;
  marks: number | null;
  max: number;
}

export interface SheetDataPayload {
  s_no?: number | null;
  section?: string | null;
  has_mst?: boolean;
  has_theory_att?: boolean;
  has_practical_att?: boolean;
  has_assignments?: boolean;
  has_labs?: boolean;
  has_viva?: boolean;
  has_units?: boolean;
  is_major_project?: boolean;
  final_submit?: string | null;
  mst_1?: SheetDataMST | null;
  mst_2?: SheetDataMST | null;
  mst_total_70?: number | null;
  mst_scaled_20?: number | null;
  attendance?: SheetDataAttendance;
  assignments?: SheetDataAssessmentItem[];
  assignments_completed?: number | null;
  assignments_total?: number | null;
  lab_records?: SheetDataAssessmentItem[];
  lab_completed?: number | null;
  lab_total?: number | null;
  internal_viva?: number | null;
  additional_assessment?: {
    units?: SheetDataAssessmentItem[];
    total?: number | null;
  } | null;
}

interface RosterStudent {
  id: string;
  enrollment_number: string;
  full_name: string;
  mst: Record<string, number>;
  mst_max: number;
  mst_final: number | null;
  assignments: Array<{ name: string; marks: number | null; status: string }>;
  assignments_completed: number;
  assignments_total: number;
  attendance_total: number | null;
  attendance_present: number | null;
  attendance_pct: number | null;
  eligibility: 'ELIGIBLE' | 'NOT_ELIGIBLE' | 'DATA_PENDING' | 'NOT_EVALUATED';
  deficiencies: Array<{ criterion: string; required: string; actual: string }>;
  extra_work_required: boolean;
  recalculated_at: string | null;
  clearance_stage: string | null;
  clearance_remarks: string | null;
  clearance_stale_reason: string | null;
  clearance_verified_at: string | null;
  sheet_data?: SheetDataPayload | null;
}

interface RosterResponse {
  subject: {
    subject_id: string;
    subject_code: string;
    subject_name: string;
    credits: number;
    section_id: string;
    section_name: string;
    session_name: string;
    semester_name: string;
    min_attendance_pct: number | null;
    min_mst_marks: number | null;
    required_assignments: number | null;
    max_mst_marks: number | null;
  };
  students: RosterStudent[];
  summary: {
    total: number;
    eligible: number;
    not_eligible: number;
    data_pending: number;
    not_evaluated: number;
    extra_work_required: number;
  };
}

interface StudentDetail {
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
  subject: RosterResponse['subject'];
  mst: Array<{ exam_name: string; marks_obtained: string | number; max_marks: string | number; updated_at: string }>;
  assignments: Array<{ assignment_name: string; marks_obtained: string | number | null; status: string; updated_at: string }>;
  attendance: null | {
    attendance_total: number | null;
    attendance_present: number | null;
    attendance_pct: string | number | null;
    effective_pct: number | null;
    source_updated_at: string | null;
    updated_at: string | null;
  };
  eligibility: null | {
    status: string;
    deficient_criteria: Array<{ criterion: string; required: string; actual: string }>;
    mst_final_marks: string | number | null;
    assignments_completed: number | null;
    assignments_required: number | null;
    extra_work_required: boolean;
    recalculated_at: string;
  };
  clearance: null | {
    id: string;
    faculty_stage: string;
    eligibility_status: string | null;
    verified_at: string | null;
    remarks: string | null;
    stale_reason: string | null;
    updated_at: string;
  };
  sheet_data?: SheetDataPayload | null;
}

type TableTab = 'OVERVIEW' | 'MST' | 'ATTENDANCE' | 'ASSIGNMENTS' | 'LABS_UNITS';

const STATUS_META: Record<string, { label: string; cls: string; icon: React.ElementType }> = {
  ELIGIBLE: { label: 'Eligible', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: CheckCircle2 },
  NOT_ELIGIBLE: { label: 'Not eligible', cls: 'bg-rose-50 text-rose-700 border-rose-200', icon: XCircle },
  DATA_PENDING: { label: 'Data pending', cls: 'bg-amber-50 text-amber-700 border-amber-200', icon: Clock },
  NOT_EVALUATED: { label: 'Not evaluated', cls: 'bg-slate-100 text-slate-600 border-slate-200', icon: Clock },
};

export function EligibilityBadge({ status, size = 'sm' }: { status: string; size?: 'sm' | 'md' }) {
  const meta = STATUS_META[status] ?? STATUS_META.NOT_EVALUATED;
  const Icon = meta.icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border font-medium ${meta.cls} ${
      size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs'
    }`}>
      <Icon size={size === 'sm' ? 11 : 13} /> {meta.label}
    </span>
  );
}

const CLEARANCE_STAGE_META: Record<string, string> = {
  NOT_STARTED: 'bg-slate-100 text-slate-600 border-slate-200',
  DATA_PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  DATA_AVAILABLE: 'bg-sky-50 text-sky-700 border-sky-200',
  PENDING_VERIFICATION: 'bg-amber-50 text-amber-700 border-amber-200',
  VERIFIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  RETURNED_FOR_CORRECTION: 'bg-rose-50 text-rose-700 border-rose-200',
  FORWARDED: 'bg-blue-50 text-blue-700 border-blue-200',
  BLOCKED: 'bg-rose-100 text-rose-800 border-rose-300',
};

export function ClearanceBadge({ stage, stale }: { stage: string | null; stale?: string | null }) {
  const label = stage ? stage.replace(/_/g, ' ') : 'NOT STARTED';
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <span className={`inline-flex items-center rounded-full border font-medium px-2 py-0.5 text-[10px] whitespace-nowrap ${
        CLEARANCE_STAGE_META[stage ?? 'NOT_STARTED'] ?? CLEARANCE_STAGE_META.NOT_STARTED
      }`}>
        {label}
      </span>
      {stale && <span className="text-[9px] font-medium text-amber-700">stale data</span>}
    </span>
  );
}

function num(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const StatTile: React.FC<{ label: string; value: React.ReactNode; tone?: string }> = ({ label, value, tone }) => (
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-2xs">
    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
    <div className={`text-xl font-semibold leading-tight mt-0.5 ${tone ?? 'text-slate-900'}`}>{value}</div>
  </div>
);

export const FacultySubjectPage: React.FC = () => {
  const { subjectId = '', sectionId = '' } = useParams();
  const [data, setData] = useState<RosterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [tableTab, setTableTab] = useState<TableTab>('OVERVIEW');
  const [recalculating, setRecalculating] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<StudentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [clearanceRemarks, setClearanceRemarks] = useState('');
  const [clearanceBusy, setClearanceBusy] = useState<'VERIFY' | 'RETURN' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async (status = statusFilter) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ sectionId });
      if (status) qs.set('status', status);
      setData(await api.get<RosterResponse>(`/api/faculty/subjects/${subjectId}/students?${qs.toString()}`));
    } catch (err: any) {
      setError(err?.message || 'Could not load the subject roster.');
    } finally {
      setLoading(false);
    }
  }, [subjectId, sectionId, statusFilter]);

  useEffect(() => { void load(); }, [load]);

  const recalculate = async () => {
    setRecalculating(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.post<{ recalculated: number; statuses: Record<string, number> }>(
        `/api/faculty/subjects/${subjectId}/recalculate`, { sectionId }
      );
      setNotice(
        `Recalculated ${result.recalculated} student(s): ${result.statuses.ELIGIBLE ?? 0} eligible, ` +
        `${result.statuses.NOT_ELIGIBLE ?? 0} not eligible, ${result.statuses.DATA_PENDING ?? 0} data pending.`
      );
      await load();
    } catch (err: any) {
      setError(err?.message || 'Eligibility recalculation failed.');
    } finally {
      setRecalculating(false);
    }
  };

  const openDetail = async (id: string) => {
    setDetailId(id);
    setDetail(null);
    setDetailLoading(true);
    setActionError(null);
    try {
      const loaded = await api.get<StudentDetail>(`/api/faculty/students/${id}?subjectId=${subjectId}`);
      setDetail(loaded);
      setClearanceRemarks('');
    } catch (err: any) {
      setError(err?.message || 'Could not load the student detail.');
      setDetailId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const runClearanceAction = async (action: 'VERIFY' | 'RETURN') => {
    if (!detail) return;
    setActionError(null);
    setNotice(null);
    if (action === 'RETURN' && !clearanceRemarks.trim()) {
      setActionError('Remarks are required when returning a subject clearance.');
      return;
    }
    setClearanceBusy(action);
    try {
      const result = await api.post<{ exit_stage: string }>(
        `/api/clearance/subjects/${subjectId}/students/${detail.student.id}/action`,
        { action, sectionId, remarks: clearanceRemarks.trim() || undefined }
      );
      setNotice(
        action === 'VERIFY'
          ? `Subject clearance verified for ${detail.student.enrollment_number}.`
          : `Subject clearance returned for correction (${result.exit_stage.replace(/_/g, ' ')}).`
      );
      await load();
      const refreshed = await api.get<StudentDetail>(
        `/api/faculty/students/${detail.student.id}?subjectId=${subjectId}`
      );
      setDetail(refreshed);
      setClearanceRemarks('');
    } catch (err: any) {
      setActionError(err?.message || 'The clearance action failed.');
    } finally {
      setClearanceBusy(null);
    }
  };

  const caps = useMemo(() => {
    const sample = data?.students.find((s) => s.sheet_data)?.sheet_data;
    const code = data?.subject?.subject_code ?? '';
    const isCompactProj = !!sample?.is_major_project || code === 'AD508' || code === 'AD706';
    const hasMst = !isCompactProj && (sample?.has_mst ?? code !== 'AD506');
    const hasTheoryAtt = !isCompactProj && (sample?.has_theory_att ?? code !== 'AD506');
    const hasAssignments = !isCompactProj && (sample?.has_assignments ?? (sample ? (sample.assignments?.length ?? 0) > 0 : code !== 'AD506'));
    const hasLabs = !isCompactProj && (sample?.has_labs ?? (sample ? (sample.lab_records?.length ?? 0) > 0 : code !== 'AD504'));
    const hasViva = !isCompactProj && (sample?.has_viva ?? !['AD504', 'AD506'].includes(code));
    const hasUnits = !isCompactProj && (sample?.has_units ?? (sample ? (sample.additional_assessment?.units?.length ?? 0) > 0 : code !== 'AD506'));
    return { isCompactProj, hasMst, hasTheoryAtt, hasAssignments, hasLabs, hasViva, hasUnits };
  }, [data]);

  const filtered = useMemo(() => {
    if (!data) return [];
    const term = search.trim().toLowerCase();
    if (!term) return data.students;
    return data.students.filter(
      (s) => s.enrollment_number.toLowerCase().includes(term) || s.full_name.toLowerCase().includes(term)
    );
  }, [data, search]);

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/faculty" className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800">
            <ArrowLeft size={12} /> Faculty workspace
          </Link>
          <h1 className="text-lg font-semibold text-slate-900 mt-1">
            {data ? `${data.subject.subject_code} — ${data.subject.subject_name}` : 'Subject roster'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {data ? `Section ${data.subject.section_name} · ${data.subject.semester_name} · ${data.subject.session_name}` : 'Loading subject context…'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/faculty/excel"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3 py-2 shadow-2xs"
          >
            <FileSpreadsheet size={14} className="text-emerald-600" /> Excel Sync
          </Link>
          <button
            onClick={() => void recalculate()}
            disabled={recalculating}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-lg px-3 py-2 shadow-2xs"
          >
            {recalculating ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            {recalculating ? 'Recalculating…' : 'Recalculate eligibility'}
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

      {/* Summary KPI Tiles */}
      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <StatTile label="Students" value={data.summary.total} />
          <StatTile label="Eligible" value={data.summary.eligible} tone="text-emerald-700" />
          <StatTile label="Not eligible" value={data.summary.not_eligible} tone="text-rose-700" />
          <StatTile label="Data pending" value={data.summary.data_pending} tone="text-amber-700" />
          <StatTile label="Not evaluated" value={data.summary.not_evaluated} tone="text-slate-600" />
          <StatTile label="Extra work" value={data.summary.extra_work_required} tone="text-rose-700" />
        </div>
      )}

      {/* Main Roster Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
        {/* Table View Switcher Tabs */}
        <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mr-2 flex items-center gap-1">
            <Layers size={13} /> View:
          </span>
          <button
            onClick={() => setTableTab('OVERVIEW')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              tableTab === 'OVERVIEW'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/80'
            }`}
          >
            📊 Assessment Overview
          </button>
          {caps.hasMst && (
            <button
              onClick={() => setTableTab('MST')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                tableTab === 'MST'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/80'
              }`}
            >
              📝 MST I & II Breakdown
            </button>
          )}
          {!caps.isCompactProj && (
            <button
              onClick={() => setTableTab('ATTENDANCE')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                tableTab === 'ATTENDANCE'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/80'
              }`}
            >
              📅 Attendance Register
            </button>
          )}
          {caps.hasAssignments && (
            <button
              onClick={() => setTableTab('ASSIGNMENTS')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                tableTab === 'ASSIGNMENTS'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/80'
              }`}
            >
              📚 Assignments (A1 - A5)
            </button>
          )}
          {(caps.hasLabs || caps.hasUnits || caps.hasViva) && (
            <button
              onClick={() => setTableTab('LABS_UNITS')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                tableTab === 'LABS_UNITS'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/80'
              }`}
            >
              🔬 {caps.hasLabs && !caps.hasUnits ? 'Lab Record' : (!caps.hasLabs && caps.hasUnits ? 'Unit Assessments' : 'Labs & Unit Assessments')}
            </button>
          )}
        </div>

        {/* Search & Filter Toolbar */}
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
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">All statuses</option>
            <option value="ELIGIBLE">Eligible</option>
            <option value="NOT_ELIGIBLE">Not eligible</option>
            <option value="DATA_PENDING">Data pending</option>
            <option value="NOT_EVALUATED">Not evaluated</option>
          </select>
          <button
            onClick={() => void load()}
            className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 px-2 py-1.5 border border-slate-200 rounded-lg bg-white"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Reload
          </button>
        </div>

        {/* Table Content */}
        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 text-xs text-slate-500 py-16">
            <Loader2 size={16} className="animate-spin" /> Loading roster…
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center">
            <Users size={24} className="mx-auto text-slate-300" />
            <p className="text-xs text-slate-500 mt-2">
              {data?.students.length === 0 ? 'No students match the current status filter.' : 'No students match your search.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] whitespace-nowrap">
              {/* Tab-Specific Thead */}
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                {tableTab === 'OVERVIEW' && (
                  <tr>
                    <th className="text-left font-semibold px-4 py-2.5">Enrollment</th>
                    <th className="text-left font-semibold px-4 py-2.5">Student Name</th>
                    {caps.hasMst && <th className="text-right font-semibold px-3 py-2.5">MST I (28)</th>}
                    {caps.hasMst && <th className="text-right font-semibold px-3 py-2.5">Scaled (20)</th>}
                    {!caps.isCompactProj && (
                      <th className="text-right font-semibold px-3 py-2.5">{caps.hasTheoryAtt ? 'Att. %' : 'Practical Att. %'}</th>
                    )}
                    {caps.hasAssignments && <th className="text-right font-semibold px-3 py-2.5">Assignments</th>}
                    {caps.hasLabs && <th className="text-right font-semibold px-3 py-2.5">Labs</th>}
                    {caps.isCompactProj && <th className="text-center font-semibold px-3 py-2.5">Final Submit</th>}
                    <th className="text-left font-semibold px-3 py-2.5">Eligibility</th>
                    <th className="text-left font-semibold px-3 py-2.5">Clearance</th>
                    <th className="text-left font-semibold px-3 py-2.5">Gaps</th>
                    <th className="w-8" />
                  </tr>
                )}

                {tableTab === 'MST' && (
                  <tr>
                    <th className="text-left font-semibold px-4 py-2.5">Enrollment</th>
                    <th className="text-left font-semibold px-4 py-2.5">Student Name</th>
                    <th className="text-center font-semibold px-3 py-2.5">MST 1</th>
                    <th className="text-right font-semibold px-3 py-2.5">CO1 (14)</th>
                    <th className="text-right font-semibold px-3 py-2.5">CO2 (14)</th>
                    <th className="text-right font-semibold px-3 py-2.5 bg-blue-50/50 text-blue-900">Total (28)</th>
                    <th className="text-center font-semibold px-3 py-2.5">MST 2</th>
                    <th className="text-right font-semibold px-3 py-2.5">CO3 (14)</th>
                    <th className="text-right font-semibold px-3 py-2.5">CO4 (14)</th>
                    <th className="text-right font-semibold px-3 py-2.5">CO5 (14)</th>
                    <th className="text-right font-semibold px-3 py-2.5 bg-blue-50/50 text-blue-900">Total (42)</th>
                    <th className="text-right font-semibold px-3 py-2.5">Tot (70)</th>
                    <th className="text-right font-semibold px-3 py-2.5 bg-indigo-50/50 text-indigo-900">Scaled (20)</th>
                    <th className="w-8" />
                  </tr>
                )}

                {tableTab === 'ATTENDANCE' && (
                  <tr>
                    <th className="text-left font-semibold px-4 py-2.5">Enrollment</th>
                    <th className="text-left font-semibold px-4 py-2.5">Student Name</th>
                    {caps.hasTheoryAtt && <th className="text-right font-semibold px-3 py-2.5">Theory Att. %</th>}
                    <th className="text-right font-semibold px-3 py-2.5">Practical Att. %</th>
                    {caps.hasTheoryAtt && <th className="text-right font-semibold px-3 py-2.5 bg-blue-50/50 text-blue-900">Combined Att. %</th>}
                    <th className="text-right font-semibold px-3 py-2.5">Att. Marks (10)</th>
                    <th className="text-left font-semibold px-3 py-2.5">Eligibility Condition (≥ 75%)</th>
                    <th className="w-8" />
                  </tr>
                )}

                {tableTab === 'ASSIGNMENTS' && (
                  <tr>
                    <th className="text-left font-semibold px-4 py-2.5">Enrollment</th>
                    <th className="text-left font-semibold px-4 py-2.5">Student Name</th>
                    <th className="text-right font-semibold px-3 py-2.5">A1 (20)</th>
                    <th className="text-right font-semibold px-3 py-2.5">A2 (20)</th>
                    <th className="text-right font-semibold px-3 py-2.5">A3 (20)</th>
                    <th className="text-right font-semibold px-3 py-2.5">A4 (20)</th>
                    <th className="text-right font-semibold px-3 py-2.5">A5 (20)</th>
                    <th className="text-right font-semibold px-3 py-2.5 bg-emerald-50/50 text-emerald-900">Total (100)</th>
                    <th className="text-center font-semibold px-3 py-2.5">Done / 5</th>
                    <th className="text-left font-semibold px-3 py-2.5">Status</th>
                    <th className="w-8" />
                  </tr>
                )}

                {tableTab === 'LABS_UNITS' && (
                  <tr>
                    <th className="text-left font-semibold px-4 py-2.5">Enrollment</th>
                    <th className="text-left font-semibold px-4 py-2.5">Student Name</th>
                    {caps.hasLabs && <th className="text-center font-semibold px-3 py-2.5">Labs Done (10)</th>}
                    {caps.hasLabs && <th className="text-right font-semibold px-3 py-2.5 bg-blue-50/50 text-blue-900">Lab Tot (5)</th>}
                    {caps.hasViva && <th className="text-right font-semibold px-3 py-2.5 text-indigo-700">Internal Viva (10)</th>}
                    {caps.hasUnits && (
                      <>
                        <th className="text-right font-semibold px-2 py-2.5">Unit 1</th>
                        <th className="text-right font-semibold px-2 py-2.5">Unit 2</th>
                        <th className="text-right font-semibold px-2 py-2.5">Unit 3</th>
                        <th className="text-right font-semibold px-2 py-2.5">Unit 4</th>
                        <th className="text-right font-semibold px-2 py-2.5">Unit 5</th>
                        <th className="text-right font-semibold px-3 py-2.5 bg-indigo-50/50 text-indigo-900">Unit Tot (50)</th>
                      </>
                    )}
                    <th className="w-8" />
                  </tr>
                )}
              </thead>

              {/* Tbody */}
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s) => {
                  const sheet = s.sheet_data;
                  const mst1Score = sheet?.mst_1?.total_28 ?? s.mst['MST 1'] ?? null;
                  const scaledScore = sheet?.mst_scaled_20 ?? s.mst_final ?? (s.mst['MST (Scaled)'] ?? null);
                  const isMstPassing = scaledScore !== null && scaledScore >= (data?.subject.min_mst_marks ?? 7);

                  const attTh = sheet?.attendance?.th_pct ?? null;
                  const attPr = sheet?.attendance?.pr_pct ?? null;
                  const attComb = sheet?.attendance?.combined_pct ?? s.attendance_pct;
                  const attMarks = sheet?.attendance?.marks_10 ?? null;

                  const asgs = sheet?.assignments ?? [];
                  const asgTot = sheet?.assignments_total ?? null;

                  const labDone = sheet?.lab_completed ?? 0;
                  const labTot = sheet?.lab_total ?? null;
                  const viva = sheet?.internal_viva ?? null;
                  const units = sheet?.additional_assessment?.units ?? [];
                  const unitTot = sheet?.additional_assessment?.total ?? null;

                  return (
                    <tr
                      key={s.id}
                      className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                      onClick={() => void openDetail(s.id)}
                    >
                      {/* Common: Enrollment & Student Name */}
                      <td className="px-4 py-2.5 font-medium text-slate-800 whitespace-nowrap">{s.enrollment_number}</td>
                      <td className="px-4 py-2.5 text-slate-700 max-w-[170px] truncate">{s.full_name}</td>

                      {/* --- OVERVIEW TAB CELLS --- */}
                      {tableTab === 'OVERVIEW' && (
                        <>
                          {caps.hasMst && (
                            <td className="px-3 py-2.5 text-right font-medium text-slate-800">
                              {mst1Score !== null ? `${mst1Score}/28` : '—'}
                              <span className="block text-[9px] text-slate-400 font-normal">
                                {sheet?.mst_1?.co1 !== null && sheet?.mst_1?.co1 !== undefined
                                  ? `CO1:${sheet.mst_1.co1} · CO2:${sheet.mst_1.co2}`
                                  : (sheet?.mst_1?.present === 'A' ? 'Absent' : '')}
                              </span>
                            </td>
                          )}
                          {caps.hasMst && (
                            <td className={`px-3 py-2.5 text-right font-semibold ${
                              scaledScore !== null && !isMstPassing ? 'text-rose-600' : 'text-slate-800'
                            }`}>
                              {scaledScore !== null ? `${scaledScore}/20` : '—'}
                              <span className="block text-[9px] text-slate-400 font-normal">
                                {sheet?.mst_total_70 !== null && sheet?.mst_total_70 !== undefined
                                  ? `Tot:${sheet.mst_total_70}/70`
                                  : ''}
                              </span>
                            </td>
                          )}
                          {!caps.isCompactProj && (
                            <td className={`px-3 py-2.5 text-right font-medium ${
                              attComb !== null && attComb < 75 ? 'text-rose-600' : 'text-slate-700'
                            }`}>
                              {attComb === null ? '—' : `${attComb}%`}
                            </td>
                          )}
                          {caps.hasAssignments && (
                            <td className="px-3 py-2.5 text-right text-slate-700">
                              <span className="font-medium">{s.assignments_completed}/5</span>
                            </td>
                          )}
                          {caps.hasLabs && (
                            <td className="px-3 py-2.5 text-right text-slate-700">
                              <span className="font-medium">{labDone}/10</span>
                            </td>
                          )}
                          {caps.isCompactProj && (
                            <td className="px-3 py-2.5 text-center">
                              <span className={`font-semibold text-[10px] ${sheet?.final_submit ? 'text-emerald-700' : 'text-amber-700'}`}>
                                {sheet?.final_submit || 'Pending'}
                              </span>
                            </td>
                          )}
                          <td className="px-3 py-2.5"><EligibilityBadge status={s.eligibility} /></td>
                          <td className="px-3 py-2.5">
                            <ClearanceBadge stage={s.clearance_stage} stale={s.clearance_stale_reason} />
                          </td>
                          <td className="px-3 py-2.5 text-slate-500 max-w-[140px] truncate">
                            {s.deficiencies.length === 0 ? (
                              <span className="text-emerald-600 font-medium">No gaps</span>
                            ) : (
                              <span className="text-rose-600 text-[10px]" title={s.deficiencies.map((d) => `${d.criterion}: ${d.actual} vs ${d.required}`).join('; ')}>
                                {s.deficiencies.map((d) => d.criterion).join(', ')}
                              </span>
                            )}
                          </td>
                        </>
                      )}

                      {/* --- MST TAB CELLS --- */}
                      {tableTab === 'MST' && (
                        <>
                          <td className="px-3 py-2.5 text-center">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              sheet?.mst_1?.present === 'P' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                            }`}>
                              {sheet?.mst_1?.present || '—'}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right text-slate-700">{sheet?.mst_1?.co1 ?? '—'}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700">{sheet?.mst_1?.co2 ?? '—'}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-blue-700 bg-blue-50/30">
                            {sheet?.mst_1?.total_28 !== null && sheet?.mst_1?.total_28 !== undefined ? `${sheet.mst_1.total_28}/28` : '—'}
                          </td>

                          <td className="px-3 py-2.5 text-center">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              sheet?.mst_2?.present === 'P' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                            }`}>
                              {sheet?.mst_2?.present || '—'}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right text-slate-700">{sheet?.mst_2?.co3 ?? '—'}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700">{sheet?.mst_2?.co4 ?? '—'}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700">{sheet?.mst_2?.co5 ?? '—'}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-blue-700 bg-blue-50/30">
                            {sheet?.mst_2?.total_42 !== null && sheet?.mst_2?.total_42 !== undefined ? `${sheet.mst_2.total_42}/42` : '—'}
                          </td>

                          <td className="px-3 py-2.5 text-right font-medium text-slate-800">
                            {sheet?.mst_total_70 !== null && sheet?.mst_total_70 !== undefined ? `${sheet.mst_total_70}/70` : '—'}
                          </td>
                          <td className={`px-3 py-2.5 text-right font-bold bg-indigo-50/30 ${
                            scaledScore !== null && !isMstPassing ? 'text-rose-600' : 'text-indigo-800'
                          }`}>
                            {scaledScore !== null ? `${scaledScore}/20` : '—'}
                          </td>
                        </>
                      )}

                      {/* --- ATTENDANCE TAB CELLS --- */}
                      {tableTab === 'ATTENDANCE' && (
                        <>
                          {caps.hasTheoryAtt && (
                            <td className="px-3 py-2.5 text-right font-medium text-slate-700">
                              {attTh !== null ? `${attTh}%` : '—'}
                            </td>
                          )}
                          <td className="px-3 py-2.5 text-right font-medium text-slate-700">
                            {attPr !== null ? `${attPr}%` : '—'}
                          </td>
                          {caps.hasTheoryAtt && (
                            <td className={`px-3 py-2.5 text-right font-bold bg-blue-50/30 ${
                              attComb !== null && attComb < 75 ? 'text-rose-600' : 'text-blue-900'
                            }`}>
                              {attComb !== null ? `${attComb}%` : '—'}
                            </td>
                          )}
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-800">
                            {attMarks !== null ? `${attMarks}/10` : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-left">
                            {attComb !== null ? (
                              attComb >= 75 ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium text-[10px]">
                                  <CheckCircle2 size={11} /> Eligible (≥ 75%)
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-rose-700 font-medium text-[10px]">
                                  <XCircle size={11} /> Deficient ({attComb}%)
                                </span>
                              )
                            ) : (
                              <span className="text-slate-400 text-[10px]">No data</span>
                            )}
                          </td>
                        </>
                      )}

                      {/* --- ASSIGNMENTS TAB CELLS --- */}
                      {tableTab === 'ASSIGNMENTS' && (
                        <>
                          <td className="px-3 py-2.5 text-right text-slate-700 font-medium">{asgs[0]?.marks ?? '—'}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700 font-medium">{asgs[1]?.marks ?? '—'}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700 font-medium">{asgs[2]?.marks ?? '—'}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700 font-medium">{asgs[3]?.marks ?? '—'}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700 font-medium">{asgs[4]?.marks ?? '—'}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-emerald-800 bg-emerald-50/30">
                            {asgTot !== null ? `${asgTot}/100` : (asgs.some((a) => a.marks !== null) ? `${asgs.reduce((n, a) => n + (a.marks ?? 0), 0)}/100` : '—')}
                          </td>
                          <td className="px-3 py-2.5 text-center font-semibold text-slate-800">
                            {s.assignments_completed}/5
                          </td>
                          <td className="px-3 py-2.5 text-left">
                            {s.assignments_completed >= 5 ? (
                              <span className="text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded text-[10px] font-medium">
                                Complete
                              </span>
                            ) : (
                              <span className="text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded text-[10px] font-medium">
                                {5 - s.assignments_completed} Pending
                              </span>
                            )}
                          </td>
                        </>
                      )}

                      {/* --- LABS & UNITS TAB CELLS --- */}
                      {tableTab === 'LABS_UNITS' && (
                        <>
                          {caps.hasLabs && <td className="px-3 py-2.5 text-center font-semibold text-slate-800">{labDone}/10</td>}
                          {caps.hasLabs && (
                            <td className="px-3 py-2.5 text-right font-bold text-blue-800 bg-blue-50/30">
                              {labTot !== null ? `${labTot}/5` : '—'}
                            </td>
                          )}
                          {caps.hasViva && (
                            <td className="px-3 py-2.5 text-right font-semibold text-indigo-700">
                              {viva !== null ? `${viva}/10` : '—'}
                            </td>
                          )}
                          {caps.hasUnits && (
                            <>
                              <td className="px-2 py-2.5 text-right text-slate-700">{units[0]?.marks ?? '—'}</td>
                              <td className="px-2 py-2.5 text-right text-slate-700">{units[1]?.marks ?? '—'}</td>
                              <td className="px-2 py-2.5 text-right text-slate-700">{units[2]?.marks ?? '—'}</td>
                              <td className="px-2 py-2.5 text-right text-slate-700">{units[3]?.marks ?? '—'}</td>
                              <td className="px-2 py-2.5 text-right text-slate-700">{units[4]?.marks ?? '—'}</td>
                              <td className="px-3 py-2.5 text-right font-bold text-indigo-900 bg-indigo-50/30">
                                {unitTot !== null ? `${unitTot}/50` : '—'}
                              </td>
                            </>
                          )}
                        </>
                      )}

                      {/* Row Click Indicator */}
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
        Roster displays 1:1 synchronized assessment columns from the master SISTec spreadsheet. Click any student row to open the complete academic assessment drawer.
      </p>

      {/* ---------------------------------------------------- STUDENT DETAIL SIDE DRAWER --- */}
      {detailId && (
        <div className="fixed inset-0 z-40">
          <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-2xs" onClick={() => { setDetailId(null); setDetail(null); }} />
          <aside className="absolute right-0 top-0 h-full w-full max-w-xl bg-white shadow-2xl overflow-y-auto flex flex-col">
            {/* Drawer Header */}
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between">
              <div>
                <div className="text-base font-bold text-slate-900">{detail?.student.full_name ?? 'Student Assessment Record'}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {detail ? `${detail.student.enrollment_number} · Section ${detail.student.section_name} · ${detail.student.semester_name}` : 'Loading student…'}
                </div>
              </div>
              <button
                onClick={() => { setDetailId(null); setDetail(null); }}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-slate-100"
                aria-label="Close detail"
              >
                <X size={20} />
              </button>
            </div>

            {/* Drawer Body */}
            {detailLoading || !detail ? (
              <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-500 py-20">
                <Loader2 size={18} className="animate-spin text-blue-600" /> Loading student details from database…
              </div>
            ) : (
              <div className="p-5 space-y-4">
                {/* Eligibility & Recalculate status */}
                <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">Eligibility Status</div>
                    <div className="mt-1">
                      <EligibilityBadge status={detail.eligibility?.status ?? 'NOT_EVALUATED'} size="md" />
                    </div>
                  </div>
                  <div className="text-right text-[10px] text-slate-400">
                    {detail.eligibility?.recalculated_at
                      ? `Evaluated ${new Date(detail.eligibility.recalculated_at).toLocaleDateString('en-IN')}`
                      : 'Never evaluated'}
                  </div>
                </div>

                {/* Deficiencies Alert (if any) */}
                {detail.eligibility && detail.eligibility.deficient_criteria.length > 0 && (
                  <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5">
                    <div className="text-[10px] uppercase tracking-wider text-rose-700 font-bold flex items-center gap-1.5 mb-1.5">
                      <AlertTriangle size={13} /> Deficiencies to Clear
                    </div>
                    <ul className="text-xs text-rose-800 space-y-1">
                      {detail.eligibility.deficient_criteria.map((d, i) => (
                        <li key={`${d.criterion}-${i}`} className="flex items-center justify-between">
                          <span className="font-semibold">{d.criterion}:</span>
                          <span>actual <strong className="text-rose-900">{d.actual}</strong> (required: {d.required})</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Subject Clearance Verification Box */}
                {detail.clearance && (
                  <div className="border border-slate-200 bg-white rounded-xl p-3.5 space-y-2.5 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px] uppercase tracking-wider text-slate-600 font-bold flex items-center gap-1.5">
                        <Award size={14} className="text-blue-600" /> Subject Clearance Workflow
                      </div>
                      <ClearanceBadge
                        stage={detail.clearance.faculty_stage}
                        stale={detail.clearance.stale_reason}
                      />
                    </div>

                    {detail.clearance.stale_reason && (
                      <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2 text-[10px]">
                        <span className="font-bold">Stale Warning:</span> {detail.clearance.stale_reason}
                      </div>
                    )}

                    {actionError && (
                      <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-3 py-2 text-[10px]">
                        {actionError}
                      </div>
                    )}

                    {detail.clearance.remarks && (
                      <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2 text-[11px]">
                        <span className="font-semibold">Recorded Remark ({detail.clearance.faculty_stage.replace(/_/g, ' ')}): </span>
                        {detail.clearance.remarks}
                      </div>
                    )}

                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Clearance Remarks {detail.clearance.faculty_stage === 'RETURNED_FOR_CORRECTION' ? '(Optional note for re-verify)' : '(Required to Return)'}
                      </label>
                      <textarea
                        value={clearanceRemarks}
                        onChange={(e) => setClearanceRemarks(e.target.value)}
                        rows={2}
                        maxLength={2000}
                        placeholder="Explain the approval decision or what the student needs to complete…"
                        className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        onClick={() => void runClearanceAction('VERIFY')}
                        disabled={
                          clearanceBusy !== null
                          || detail.clearance.faculty_stage === 'BLOCKED'
                          || (detail.clearance.faculty_stage === 'VERIFIED' && !detail.clearance.stale_reason)
                          || (detail.clearance.faculty_stage === 'FORWARDED' && !detail.clearance.stale_reason)
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 rounded-lg px-3.5 py-2 shadow-2xs"
                      >
                        {clearanceBusy === 'VERIFY' ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                        Verify clearance
                      </button>
                      <button
                        onClick={() => void runClearanceAction('RETURN')}
                        disabled={
                          clearanceBusy !== null
                          || detail.clearance.faculty_stage === 'FORWARDED'
                          || detail.clearance.faculty_stage === 'BLOCKED'
                          || detail.clearance.faculty_stage === 'RETURNED_FOR_CORRECTION'
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 rounded-lg px-3.5 py-2"
                      >
                        {clearanceBusy === 'RETURN' ? <Loader2 size={13} className="animate-spin" /> : <XCircle size={13} />}
                        {detail.clearance.faculty_stage === 'RETURNED_FOR_CORRECTION' ? 'Returned for correction' : 'Return for correction'}
                      </button>
                    </div>
                  </div>
                )}

                {/* KPI Summary Tiles (Top Level) */}
                <div className={`grid ${caps.isCompactProj ? 'grid-cols-1' : 'grid-cols-2 sm:grid-cols-4'} gap-2`}>
                  {!caps.isCompactProj && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-center">
                      <div className="text-[9px] uppercase tracking-wide text-slate-500 font-semibold">{caps.hasTheoryAtt ? 'Attendance' : 'Practical Att.'}</div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5">
                        {detail.sheet_data?.attendance?.combined_pct !== null && detail.sheet_data?.attendance?.combined_pct !== undefined
                          ? `${detail.sheet_data.attendance.combined_pct}%`
                          : (detail.attendance?.effective_pct !== null && detail.attendance?.effective_pct !== undefined ? `${detail.attendance.effective_pct}%` : '—')}
                      </div>
                      <div className="text-[8px] text-slate-400 mt-0.5">req ≥ 75%</div>
                    </div>
                  )}

                  {caps.hasMst && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-center">
                      <div className="text-[9px] uppercase tracking-wide text-slate-500 font-semibold">MST Scaled</div>
                      <div className="text-sm font-bold text-indigo-700 mt-0.5">
                        {detail.sheet_data?.mst_scaled_20 !== null && detail.sheet_data?.mst_scaled_20 !== undefined
                          ? `${detail.sheet_data.mst_scaled_20}/20`
                          : (detail.eligibility?.mst_final_marks ? `${detail.eligibility.mst_final_marks}/20` : '—')}
                      </div>
                      <div className="text-[8px] text-slate-400 mt-0.5">pass ≥ 7/20</div>
                    </div>
                  )}

                  {caps.hasAssignments && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-center">
                      <div className="text-[9px] uppercase tracking-wide text-slate-500 font-semibold">Assignments</div>
                      <div className="text-sm font-bold text-emerald-700 mt-0.5">
                        {detail.sheet_data?.assignments_completed ?? detail.eligibility?.assignments_completed ?? 0} / 5
                      </div>
                      <div className="text-[8px] text-slate-400 mt-0.5">5 required</div>
                    </div>
                  )}

                  {caps.hasLabs && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-center">
                      <div className="text-[9px] uppercase tracking-wide text-slate-500 font-semibold">Labs Done</div>
                      <div className="text-sm font-bold text-blue-700 mt-0.5">
                        {detail.sheet_data?.lab_completed ?? 0} / 10
                      </div>
                      <div className="text-[8px] text-slate-400 mt-0.5">10 total</div>
                    </div>
                  )}

                  {caps.isCompactProj && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-center">
                      <div className="text-[9px] uppercase tracking-wide text-slate-500 font-semibold">Final Project Submit</div>
                      <div className="text-sm font-bold text-indigo-700 mt-0.5">
                        {detail.sheet_data?.final_submit || 'Pending'}
                      </div>
                    </div>
                  )}
                </div>

                {/* 1:1 ASSESSMENT BLOCKS FROM GOOGLE SPREADSHEET */}
                <div className="space-y-3.5">
                  {/* BLOCK 1: MST EXAMINATION RECORD */}
                  {caps.hasMst && (
                  <div className="border border-slate-200 rounded-xl p-3.5 bg-white shadow-2xs">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-2.5">
                      <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <GraduationCap size={15} className="text-blue-600" />
                        MST Examination Record ({data?.subject?.semester_name ?? 'Semester'})
                      </div>
                      <span className="text-[10px] font-semibold text-indigo-600 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
                        Scaled Weight: 20 Marks
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      {/* MST I */}
                      <div className="bg-slate-50/70 border border-slate-200 rounded-lg p-2.5">
                        <div className="flex items-center justify-between text-[10px] text-slate-500 font-semibold">
                          <span>MST I Data</span>
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                            detail.sheet_data?.mst_1?.present === 'P' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                          }`}>
                            {detail.sheet_data?.mst_1?.present === 'P' ? 'Present' : (detail.sheet_data?.mst_1?.present || 'Absent')}
                          </span>
                        </div>
                        <div className="text-base font-bold text-slate-900 mt-1">
                          {detail.sheet_data?.mst_1?.total_28 ?? '—'} <span className="text-xs font-normal text-slate-500">/ 28</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 text-[10px] text-slate-600 mt-2 border-t border-slate-200/60 pt-1.5">
                          <div>CO1: <strong className="text-slate-900">{detail.sheet_data?.mst_1?.co1 ?? '—'}</strong> / 14</div>
                          <div>CO2: <strong className="text-slate-900">{detail.sheet_data?.mst_1?.co2 ?? '—'}</strong> / 14</div>
                        </div>
                      </div>

                      {/* MST II */}
                      <div className="bg-slate-50/70 border border-slate-200 rounded-lg p-2.5">
                        <div className="flex items-center justify-between text-[10px] text-slate-500 font-semibold">
                          <span>MST II Data</span>
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                            detail.sheet_data?.mst_2?.present === 'P' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                          }`}>
                            {detail.sheet_data?.mst_2?.present || 'Pending'}
                          </span>
                        </div>
                        <div className="text-base font-bold text-slate-900 mt-1">
                          {detail.sheet_data?.mst_2?.total_42 ?? '—'} <span className="text-xs font-normal text-slate-500">/ 42</span>
                        </div>
                        <div className="grid grid-cols-3 gap-1 text-[9px] text-slate-600 mt-2 border-t border-slate-200/60 pt-1.5">
                          <div>CO3: <strong className="text-slate-900">{detail.sheet_data?.mst_2?.co3 ?? '—'}</strong>/14</div>
                          <div>CO4: <strong className="text-slate-900">{detail.sheet_data?.mst_2?.co4 ?? '—'}</strong>/14</div>
                          <div>CO5: <strong className="text-slate-900">{detail.sheet_data?.mst_2?.co5 ?? '—'}</strong>/14</div>
                        </div>
                      </div>
                    </div>

                    {/* MST Official SISTec Scaled Summary */}
                    <div className="mt-2.5 bg-indigo-50/50 border border-indigo-100 rounded-lg p-2.5 flex items-center justify-between text-xs">
                      <div>
                        <span className="text-slate-500 text-[10px] block">Cumulative Raw Total</span>
                        <strong className="text-slate-800 font-semibold text-sm">
                          {detail.sheet_data?.mst_total_70 ?? '—'}
                        </strong> <span className="text-[10px] text-slate-500">/ 70</span>
                      </div>
                      <div className="text-right">
                        <span className="text-indigo-600 text-[10px] font-bold uppercase tracking-wider block">Col O (Scaled SISTec 20)</span>
                        <strong className="text-indigo-900 font-bold text-base">
                          {detail.sheet_data?.mst_scaled_20 ?? '—'}
                        </strong> <span className="text-xs text-indigo-700">/ 20</span>
                        {detail.sheet_data?.mst_scaled_20 !== null && detail.sheet_data?.mst_scaled_20 !== undefined && (
                          <span className={`ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            detail.sheet_data.mst_scaled_20 >= 7 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                          }`}>
                            {detail.sheet_data.mst_scaled_20 >= 7 ? 'PASS' : 'FAIL'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  )}

                  {/* BLOCK 2: ATTENDANCE REGISTER */}
                  {!caps.isCompactProj && (
                  <div className="border border-slate-200 rounded-xl p-3.5 bg-white shadow-2xs">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-2.5">
                      <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <Calendar size={15} className="text-sky-600" />
                        Attendance Register Breakdown
                      </div>
                      <span className="text-[10px] font-semibold text-slate-500">
                        Threshold: 75%
                      </span>
                    </div>

                    <div className={`grid ${caps.hasTheoryAtt ? 'grid-cols-4' : 'grid-cols-2'} gap-2 text-center`}>
                      {caps.hasTheoryAtt && (
                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-2">
                          <div className="text-[9px] text-slate-500 font-semibold uppercase">Theory Att.</div>
                          <div className="text-sm font-bold text-slate-800 mt-0.5">
                            {detail.sheet_data?.attendance?.th_pct !== null && detail.sheet_data?.attendance?.th_pct !== undefined
                              ? `${detail.sheet_data.attendance.th_pct}%`
                              : '—'}
                          </div>
                        </div>
                      )}

                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-2">
                        <div className="text-[9px] text-slate-500 font-semibold uppercase">Practical Att.</div>
                        <div className="text-sm font-bold text-slate-800 mt-0.5">
                          {detail.sheet_data?.attendance?.pr_pct !== null && detail.sheet_data?.attendance?.pr_pct !== undefined
                            ? `${detail.sheet_data.attendance.pr_pct}%`
                            : '—'}
                        </div>
                      </div>

                      {caps.hasTheoryAtt && (
                        <div className={`border rounded-lg p-2 ${
                          (detail.sheet_data?.attendance?.combined_pct ?? 0) >= 75
                            ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                            : 'bg-rose-50/60 border-rose-200 text-rose-900'
                        }`}>
                          <div className="text-[9px] font-bold uppercase">Combined Att.</div>
                          <div className="text-sm font-extrabold mt-0.5">
                            {detail.sheet_data?.attendance?.combined_pct !== null && detail.sheet_data?.attendance?.combined_pct !== undefined
                              ? `${detail.sheet_data.attendance.combined_pct}%`
                              : (detail.attendance?.effective_pct !== null && detail.attendance?.effective_pct !== undefined ? `${detail.attendance.effective_pct}%` : '—')}
                          </div>
                        </div>
                      )}

                      <div className="bg-indigo-50/60 border border-indigo-200 rounded-lg p-2 text-indigo-900">
                        <div className="text-[9px] font-bold uppercase">Att. Marks (10)</div>
                        <div className="text-sm font-extrabold mt-0.5">
                          {detail.sheet_data?.attendance?.marks_10 !== null && detail.sheet_data?.attendance?.marks_10 !== undefined
                            ? `${detail.sheet_data.attendance.marks_10} / 10`
                            : '—'}
                        </div>
                      </div>
                    </div>
                  </div>
                  )}

                  {/* BLOCK 3: ASSIGNMENT RECORD (A1 - A5) */}
                  {caps.hasAssignments && (
                  <div className="border border-slate-200 rounded-xl p-3.5 bg-white shadow-2xs">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-2.5">
                      <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <BookOpen size={15} className="text-emerald-600" />
                        Assignment Record (A1 to A5 · 20 Marks Each)
                      </div>
                      <div className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                        Total: {detail.sheet_data?.assignments_total ?? (detail.sheet_data?.assignments?.reduce((n, a) => n + (a.marks ?? 0), 0) || '0')} / 100
                      </div>
                    </div>

                    <div className="grid grid-cols-5 gap-2 text-center">
                      {(detail.sheet_data?.assignments && detail.sheet_data.assignments.length === 5
                        ? detail.sheet_data.assignments
                        : [1, 2, 3, 4, 5].map((i) => ({ name: `A${i}`, marks: null, max: 20 }))
                      ).map((asg) => {
                        const hasMark = asg.marks !== null && asg.marks !== undefined;
                        return (
                          <div
                            key={asg.name}
                            className={`p-2 rounded-lg border text-center transition-all ${
                              hasMark && asg.marks! > 0
                                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                                : 'bg-slate-50 border-slate-200 text-slate-400'
                            }`}
                          >
                            <div className="text-[10px] font-bold">{asg.name} (20)</div>
                            <div className="text-sm font-bold mt-1">
                              {hasMark ? asg.marks : '—'}
                            </div>
                            <div className="text-[8px] mt-0.5 text-slate-400">
                              {hasMark && asg.marks! > 0 ? 'Submitted' : 'Pending'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  )}

                  {/* BLOCK 4: LAB RECORD (LAB 1 TO 10) */}
                  {caps.hasLabs && (
                  <div className="border border-slate-200 rounded-xl p-3.5 bg-white shadow-2xs">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-2.5">
                      <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <Beaker size={15} className="text-blue-600" />
                        Lab Record (Experiments 1 - 10 · 10 Marks Each)
                      </div>
                      <div className="text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                        Scaled Total: {detail.sheet_data?.lab_total ?? '0'} / 5
                      </div>
                    </div>

                    <div className="grid grid-cols-5 gap-1.5 text-center">
                      {(detail.sheet_data?.lab_records && detail.sheet_data.lab_records.length === 10
                        ? detail.sheet_data.lab_records
                        : Array.from({ length: 10 }, (_, i) => ({ name: `Lab_${i + 1}`, marks: null, max: 10 }))
                      ).map((lab) => {
                        const hasMark = lab.marks !== null && lab.marks !== undefined;
                        return (
                          <div
                            key={lab.name}
                            className={`p-1.5 rounded-lg border text-center transition-all ${
                              hasMark && lab.marks! > 0
                                ? 'bg-blue-50/70 border-blue-200 text-blue-900'
                                : 'bg-slate-50 border-slate-200 text-slate-400'
                            }`}
                          >
                            <div className="text-[9px] font-semibold">{lab.name.replace('_', ' ')}</div>
                            <div className="text-xs font-bold mt-0.5">
                              {hasMark ? lab.marks : '—'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  )}

                  {/* BLOCK 5: INTERNAL VIVA & ADDITIONAL UNIT ASSESSMENT */}
                  {(caps.hasViva || caps.hasUnits) && (
                  <div className="border border-slate-200 rounded-xl p-3.5 bg-white shadow-2xs">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-2.5">
                      <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <FileText size={15} className="text-indigo-600" />
                        {caps.hasViva ? 'Internal Viva & Additional Unit Assessment' : 'Additional Unit Assessment'}
                      </div>
                      <span className="text-[10px] font-semibold text-slate-500">
                        Max: {caps.hasViva ? '60' : '50'} Marks
                      </span>
                    </div>

                    <div className="flex items-center gap-3 mb-2.5">
                      {caps.hasViva && (
                        <div className="flex-1 bg-gradient-to-r from-indigo-50 to-purple-50 border border-indigo-200 rounded-lg p-2.5 flex items-center justify-between">
                          <div>
                            <div className="text-[10px] font-bold text-indigo-900 uppercase">Internal Viva (10)</div>
                            <div className="text-[9px] text-indigo-600">Oral examination assessment</div>
                          </div>
                          <div className="text-base font-extrabold text-indigo-900">
                            {detail.sheet_data?.internal_viva !== null && detail.sheet_data?.internal_viva !== undefined
                              ? `${detail.sheet_data.internal_viva} / 10`
                              : '— / 10'}
                          </div>
                        </div>
                      )}

                      {caps.hasUnits && (
                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-right min-w-[110px]">
                          <div className="text-[9px] font-bold text-slate-500 uppercase">Units Total</div>
                          <div className="text-sm font-bold text-slate-800">
                            {detail.sheet_data?.additional_assessment?.total !== null && detail.sheet_data?.additional_assessment?.total !== undefined
                              ? `${detail.sheet_data.additional_assessment.total} / 50`
                              : '— / 50'}
                          </div>
                        </div>
                      )}
                    </div>

                    {caps.hasUnits && (
                    <div className="grid grid-cols-5 gap-1.5 text-center">
                      {(detail.sheet_data?.additional_assessment?.units && detail.sheet_data.additional_assessment.units.length === 5
                        ? detail.sheet_data.additional_assessment.units
                        : [1, 2, 3, 4, 5].map((u) => ({ name: `UNIT ${u}`, marks: null, max: 10 }))
                      ).map((u) => {
                        const hasMark = u.marks !== null && u.marks !== undefined;
                        return (
                          <div
                            key={u.name}
                            className={`p-1.5 rounded-lg border text-center ${
                              hasMark && u.marks! > 0
                                ? 'bg-indigo-50/60 border-indigo-200 text-indigo-900'
                                : 'bg-slate-50 border-slate-200 text-slate-400'
                            }`}
                          >
                            <div className="text-[9px] font-semibold">{u.name}</div>
                            <div className="text-xs font-bold mt-0.5">
                              {hasMark ? u.marks : '—'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    )}
                  </div>
                  )}
                </div>

                <div className="pt-2 text-center border-t border-slate-100">
                  <p className="text-[10px] text-slate-400">
                    Source: Google Sheets live integration · Synced daily at 5:00 PM IST · Audit ledger enabled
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

export default FacultySubjectPage;
