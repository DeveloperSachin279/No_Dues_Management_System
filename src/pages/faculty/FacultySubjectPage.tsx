import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, CheckCircle2, ChevronRight, Clock, FileSpreadsheet,
  Loader2, RefreshCw, Search, Users, X, XCircle,
} from 'lucide-react';
import { api } from '../../api/client';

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
}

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
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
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
      setClearanceRemarks(loaded.clearance?.remarks ?? '');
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
      setClearanceRemarks(refreshed.clearance?.remarks ?? '');
    } catch (err: any) {
      setActionError(err?.message || 'The clearance action failed.');
    } finally {
      setClearanceBusy(null);
    }
  };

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
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3 py-2"
          >
            <FileSpreadsheet size={14} /> Excel Sync
          </Link>
          <button
            onClick={() => void recalculate()}
            disabled={recalculating}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-lg px-3 py-2"
          >
            {recalculating ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            {recalculating ? 'Recalculating…' : 'Recalculate eligibility'}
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
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <StatTile label="Students" value={data.summary.total} />
          <StatTile label="Eligible" value={data.summary.eligible} tone="text-emerald-700" />
          <StatTile label="Not eligible" value={data.summary.not_eligible} tone="text-rose-700" />
          <StatTile label="Data pending" value={data.summary.data_pending} tone="text-amber-700" />
          <StatTile label="Not evaluated" value={data.summary.not_evaluated} tone="text-slate-600" />
          <StatTile label="Extra work" value={data.summary.extra_work_required} tone="text-rose-700" />
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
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
            className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 px-1"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Reload
          </button>
        </div>

        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 text-xs text-slate-500 py-12">
            <Loader2 size={16} className="animate-spin" /> Loading roster…
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center">
            <Users size={22} className="mx-auto text-slate-300" />
            <p className="text-xs text-slate-500 mt-2">
              {data?.students.length === 0 ? 'No students match the current status filter.' : 'No students match your search.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">Enrollment</th>
                  <th className="text-left font-medium px-4 py-2.5">Student</th>
                  <th className="text-right font-medium px-4 py-2.5">Attendance</th>
                  <th className="text-right font-medium px-4 py-2.5">MST (best)</th>
                  <th className="text-right font-medium px-4 py-2.5">Assignments</th>
                  <th className="text-left font-medium px-4 py-2.5">Eligibility</th>
                  <th className="text-left font-medium px-4 py-2.5">Clearance</th>
                  <th className="text-left font-medium px-4 py-2.5">Gap</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s) => {
                  const mstBest = s.mst_final ?? (Object.keys(s.mst).length > 0 ? Math.max(...Object.values(s.mst)) : null);
                  return (
                    <tr
                      key={s.id}
                      className="hover:bg-slate-50/70 cursor-pointer"
                      onClick={() => void openDetail(s.id)}
                    >
                      <td className="px-4 py-2.5 font-medium text-slate-800 whitespace-nowrap">{s.enrollment_number}</td>
                      <td className="px-4 py-2.5 text-slate-700 max-w-[200px] truncate">{s.full_name}</td>
                      <td className={`px-4 py-2.5 text-right font-medium ${
                        s.attendance_pct !== null && s.attendance_pct < 75 ? 'text-rose-700' : 'text-slate-700'
                      }`}>
                        {s.attendance_pct === null ? '—' : `${s.attendance_pct}%`}
                        <span className="text-slate-400 font-normal">
                          {s.attendance_total !== null ? ` (${s.attendance_present}/${s.attendance_total})` : ''}
                        </span>
                      </td>
                      <td className={`px-4 py-2.5 text-right font-medium ${
                        mstBest !== null && mstBest < 15 ? 'text-rose-700' : 'text-slate-700'
                      }`}>
                        {mstBest === null ? '—' : `${mstBest}/${s.mst_max}`}
                        <span className="block text-[9px] text-slate-400 font-normal">
                          {Object.entries(s.mst).map(([k, v]) => `${k} ${v}`).join(' · ') || 'no MST'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-700">
                        {s.assignments_completed}/{s.assignments_total > 0 ? s.assignments_total : (data?.subject.required_assignments ?? 0)}
                      </td>
                      <td className="px-4 py-2.5"><EligibilityBadge status={s.eligibility} /></td>
                      <td className="px-4 py-2.5">
                        <ClearanceBadge stage={s.clearance_stage} stale={s.clearance_stale_reason} />
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 max-w-[170px]">
                        {s.deficiencies.length === 0 ? (
                          <span className="text-emerald-600">No gaps</span>
                        ) : (
                          <span className="line-clamp-2" title={s.deficiencies.map((d) => `${d.criterion}: ${d.actual} vs ${d.required}`).join('; ')}>
                            {s.deficiencies.map((d) => d.criterion).join(', ')}
                          </span>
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
        Roster values are read from the central database. “Not evaluated” means no eligibility snapshot exists yet —
        run recalculation (or sync a workbook) to evaluate those students. Absent students are never deleted.
      </p>

      {/* ---------------------------------------------------- detail drawer --- */}
      {detailId && (
        <div className="fixed inset-0 z-40">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => { setDetailId(null); setDetail(null); }} />
          <aside className="absolute right-0 top-0 h-full w-full max-w-lg bg-white shadow-2xl overflow-y-auto">
            <div className="sticky top-0 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-slate-900">{detail?.student.full_name ?? 'Student detail'}</div>
                <div className="text-[10px] text-slate-500">
                  {detail ? `${detail.student.enrollment_number} · Section ${detail.student.section_name}` : 'Loading…'}
                </div>
              </div>
              <button
                onClick={() => { setDetailId(null); setDetail(null); }}
                className="text-slate-400 hover:text-slate-700 p-1"
                aria-label="Close detail"
              >
                <X size={18} />
              </button>
            </div>

            {detailLoading || !detail ? (
              <div className="flex items-center justify-center gap-2 text-xs text-slate-500 py-16">
                <Loader2 size={16} className="animate-spin" /> Loading student detail…
              </div>
            ) : (
              <div className="p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">Eligibility</div>
                    <div className="mt-1">
                      <EligibilityBadge status={detail.eligibility?.status ?? 'NOT_EVALUATED'} size="md" />
                    </div>
                  </div>
                  <div className="text-right text-[10px] text-slate-400">
                    {detail.eligibility?.recalculated_at
                      ? `Recalculated ${new Date(detail.eligibility.recalculated_at).toLocaleString('en-IN')}`
                      : 'Never evaluated'}
                  </div>
                </div>

                {detail.eligibility && detail.eligibility.deficient_criteria.length > 0 && (
                  <div className="bg-rose-50 border border-rose-200 rounded-lg p-3">
                    <div className="text-[10px] uppercase tracking-wider text-rose-700 font-semibold mb-1">Deficiencies</div>
                    <ul className="text-xs text-rose-800 space-y-1">
                      {detail.eligibility.deficient_criteria.map((d, i) => (
                        <li key={`${d.criterion}-${i}`}>
                          <span className="font-medium">{d.criterion}</span>: actual {d.actual}, required {d.required}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {detail.clearance && (
                  <div className="border border-slate-200 rounded-lg p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Subject clearance</div>
                      <ClearanceBadge
                        stage={detail.clearance.faculty_stage}
                        stale={detail.clearance.stale_reason}
                      />
                    </div>

                    {detail.clearance.stale_reason && (
                      <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded px-2.5 py-1.5 text-[10px]">
                        <span className="font-semibold">Stale:</span> {detail.clearance.stale_reason}
                      </div>
                    )}

                    {actionError && (
                      <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded px-2.5 py-1.5 text-[10px]">
                        {actionError}
                      </div>
                    )}

                    <label className="block text-[10px] font-medium text-slate-600">
                      Remarks {detail.clearance.faculty_stage === 'RETURNED_FOR_CORRECTION' ? '(update reason)' : '(required to return)'}
                    </label>
                    <textarea
                      value={clearanceRemarks}
                      onChange={(e) => setClearanceRemarks(e.target.value)}
                      rows={2}
                      maxLength={2000}
                      placeholder="Explain the decision or what the student must correct…"
                      className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => void runClearanceAction('VERIFY')}
                        disabled={
                          clearanceBusy !== null
                          || detail.clearance.faculty_stage === 'BLOCKED'
                          || (detail.clearance.faculty_stage === 'VERIFIED' && !detail.clearance.stale_reason)
                          || (detail.clearance.faculty_stage === 'FORWARDED' && !detail.clearance.stale_reason)
                        }
                        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 rounded-lg px-3 py-1.5"
                      >
                        {clearanceBusy === 'VERIFY' ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                        Verify clearance
                      </button>
                      <button
                        onClick={() => void runClearanceAction('RETURN')}
                        disabled={
                          clearanceBusy !== null
                          || detail.clearance.faculty_stage === 'FORWARDED'
                          || detail.clearance.faculty_stage === 'BLOCKED'
                        }
                        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 rounded-lg px-3 py-1.5"
                      >
                        {clearanceBusy === 'RETURN' ? <Loader2 size={12} className="animate-spin" /> : <XCircle size={12} />}
                        Return for correction
                      </button>
                      <span className="text-[9px] text-slate-400">
                        Stored in the append-only approval ledger.
                      </span>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <div className="bg-slate-50 rounded-lg px-3 py-2">
                    <div className="text-[9px] uppercase tracking-wide text-slate-500">Attendance</div>
                    <div className="text-sm font-semibold text-slate-900">
                      {detail.attendance?.effective_pct === null || detail.attendance?.effective_pct === undefined
                        ? '—' : `${detail.attendance.effective_pct}%`}
                    </div>
                    <div className="text-[9px] text-slate-400">
                      {detail.attendance && detail.attendance.attendance_total !== null && detail.attendance.attendance_present !== null
                        ? `${detail.attendance.attendance_present}/${detail.attendance.attendance_total} classes` : 'no totals'}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-lg px-3 py-2">
                    <div className="text-[9px] uppercase tracking-wide text-slate-500">MST best</div>
                    <div className="text-sm font-semibold text-slate-900">
                      {detail.eligibility?.mst_final_marks === null || detail.eligibility?.mst_final_marks === undefined
                        ? '—' : String(detail.eligibility.mst_final_marks)}
                    </div>
                    <div className="text-[9px] text-slate-400">policy threshold {Number(detail.subject.min_mst_marks ?? 15)}</div>
                  </div>
                  <div className="bg-slate-50 rounded-lg px-3 py-2">
                    <div className="text-[9px] uppercase tracking-wide text-slate-500">Assignments</div>
                    <div className="text-sm font-semibold text-slate-900">
                      {detail.eligibility?.assignments_completed ?? detail.assignments.filter((a) => a.status === 'COMPLETED').length}
                      {' / '}
                      {detail.eligibility?.assignments_required ?? detail.subject.required_assignments ?? 0}
                    </div>
                    <div className="text-[9px] text-slate-400">{detail.assignments.length} recorded</div>
                  </div>
                </div>

                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1.5">MST records</div>
                  {detail.mst.length === 0 ? (
                    <div className="text-xs text-slate-400">No MST rows recorded.</div>
                  ) : (
                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <table className="w-full text-[11px]">
                        <tbody className="divide-y divide-slate-100">
                          {detail.mst.map((m) => (
                            <tr key={m.exam_name}>
                              <td className="px-3 py-2 text-slate-600">{m.exam_name}</td>
                              <td className="px-3 py-2 text-right font-medium text-slate-900">
                                {num(m.marks_obtained)} / {num(m.max_marks)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1.5">Assignments</div>
                  {detail.assignments.length === 0 ? (
                    <div className="text-xs text-slate-400">No assignment rows recorded.</div>
                  ) : (
                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <table className="w-full text-[11px]">
                        <tbody className="divide-y divide-slate-100">
                          {detail.assignments.map((a) => (
                            <tr key={a.assignment_name}>
                              <td className="px-3 py-2 text-slate-600">{a.assignment_name}</td>
                              <td className="px-3 py-2 text-right text-slate-800">
                                {a.marks_obtained === null ? '—' : num(a.marks_obtained)}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <span className={`text-[10px] font-medium ${
                                  a.status === 'COMPLETED' ? 'text-emerald-700' : 'text-amber-700'
                                }`}>{a.status}</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <p className="text-[10px] text-slate-400">
                  Source: central database · manual/admin edits are protected from Excel overwrites.
                </p>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};

export default FacultySubjectPage;
