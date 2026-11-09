import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, CheckCircle2, ChevronRight, Clock, FileSpreadsheet,
  Loader2, RefreshCw, Search, Users, X, XCircle,
} from 'lucide-react';
import { api } from '../../api/client';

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
  tg_remarks: string | null;
  data_status: 'COMPLETE' | 'PARTIAL' | 'MISSING';
  tg_stage: string;
  tg_stale_reason: string | null;
  updated_at: string | null;
}

interface RosterResponse {
  students: TgStudent[];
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
    eligibility_status: string | null;
    attendance_pct: string | number | null;
    mst_final_marks: string | number | null;
    assignments_completed: number | null;
    assignments_required: number | null;
  }>;
  summary: {
    subjects_total: number;
    faculty_forwarded: number;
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
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
    <div className={`text-xl font-semibold leading-tight mt-0.5 ${tone ?? 'text-slate-900'}`}>{value}</div>
  </div>
);

export const TgStudentsPage: React.FC = () => {
  const [data, setData] = useState<RosterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [dataFilter, setDataFilter] = useState('');
  const [duesFilter, setDuesFilter] = useState('');

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [actionBusy, setActionBusy] = useState<'VERIFY' | 'FORWARD' | 'RETURN' | 'BLOCK' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('q', search.trim());
      if (dataFilter) qs.set('data', dataFilter);
      if (duesFilter) qs.set('dues', duesFilter);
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

  const openDetail = async (id: string) => {
    setDetailId(id);
    setDetail(null);
    setDetailLoading(true);
    setActionError(null);
    try {
      const loaded = await api.get<DetailResponse>(`/api/tg/students/${id}`);
      setDetail(loaded);
      setRemarks(loaded.tg_clearance?.remarks ?? '');
    } catch (err: any) {
      setError(err?.message || 'Could not load the student detail.');
      setDetailId(null);
    } finally {
      setDetailLoading(false);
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
      setNotice(`TG clearance ${action.toLowerCase()} recorded for ${detail.student.enrollment_number}.`);
      await load();
      const refreshed = await api.get<DetailResponse>(`/api/tg/students/${detail.student.id}`);
      setDetail(refreshed);
      setRemarks(refreshed.tg_clearance?.remarks ?? '');
    } catch (err: any) {
      setActionError(err?.message || 'The TG action failed.');
    } finally {
      setActionBusy(null);
    }
  };

  const stage = detail?.tg_clearance?.tg_stage ?? 'NOT_STARTED';
  const subjectsCleared =
    detail !== null
    && detail.subjects.length > 0
    && detail.subjects.every((s) => ['VERIFIED', 'FORWARDED'].includes(s.faculty_stage) && !s.stale_reason);
  const dataComplete = detail?.tg_record?.data_status === 'COMPLETE';
  const feesCleared = detail?.tg_record?.fees_cleared === true;
  const zeroDues = !!detail?.tg_record && (detail.tg_record.total_dues ?? 0) === 0;
  const canForward = stage === 'VERIFIED' && dataComplete && feesCleared && zeroDues && subjectsCleared;
  const canVerify =
    stage !== 'BLOCKED'
    && stage !== 'FORWARDED'
    && !(stage === 'VERIFIED' && !detail?.tg_clearance?.stale_reason)
    && dataComplete;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/tg" className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800">
            <ArrowLeft size={12} /> TG workspace
          </Link>
          <h1 className="text-lg font-semibold text-slate-900 mt-1">TG Students</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            TG-owned dues, ERP attendance and clearance state · assigned students only
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/tg/excel"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3 py-2"
          >
            <FileSpreadsheet size={14} /> TG Excel Sync
          </Link>
          <button
            onClick={() => void load()}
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
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <StatTile label="Students" value={data.summary.total} />
          <StatTile label="Complete" value={data.summary.complete} tone="text-emerald-700" />
          <StatTile label="Partial" value={data.summary.partial} tone="text-amber-700" />
          <StatTile label="Missing" value={data.summary.missing} tone="text-rose-700" />
          <StatTile label="Outstanding" value={data.summary.outstanding} tone="text-rose-700" />
          <StatTile label="Fees cleared" value={data.summary.fees_cleared} tone="text-emerald-700" />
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
            value={dataFilter}
            onChange={(e) => setDataFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">All data states</option>
            <option value="COMPLETE">Complete</option>
            <option value="PARTIAL">Partial</option>
            <option value="MISSING">Missing</option>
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
            onClick={() => void load()}
            className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 px-1"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Reload
          </button>
        </div>

        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 text-xs text-slate-500 py-12">
            <Loader2 size={16} className="animate-spin" /> Loading TG roster…
          </div>
        ) : !data || data.students.length === 0 ? (
          <div className="py-12 text-center">
            <Users size={22} className="mx-auto text-slate-300" />
            <p className="text-xs text-slate-500 mt-2">No students match the current filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">Enrollment</th>
                  <th className="text-left font-medium px-4 py-2.5">Student</th>
                  <th className="text-left font-medium px-4 py-2.5">Sec</th>
                  <th className="text-right font-medium px-4 py-2.5">ERP attendance</th>
                  <th className="text-center font-medium px-4 py-2.5">Fees</th>
                  <th className="text-right font-medium px-4 py-2.5">Library</th>
                  <th className="text-right font-medium px-4 py-2.5">Hostel</th>
                  <th className="text-right font-medium px-4 py-2.5">Transport</th>
                  <th className="text-right font-medium px-4 py-2.5">Other</th>
                  <th className="text-right font-medium px-4 py-2.5">Total dues</th>
                  <th className="text-left font-medium px-4 py-2.5">Data</th>
                  <th className="text-left font-medium px-4 py-2.5">TG stage</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.students.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70 cursor-pointer" onClick={() => void openDetail(s.id)}>
                    <td className="px-4 py-2.5 font-medium text-slate-800 whitespace-nowrap">{s.enrollment_number}</td>
                    <td className="px-4 py-2.5 text-slate-700 max-w-[180px] truncate">{s.full_name}</td>
                    <td className="px-4 py-2.5 text-slate-500">{s.section_name}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">
                      {s.erp_attendance_pct === null ? '—' : `${s.erp_attendance_pct}%`}
                      {s.erp_attendance_total !== null && s.erp_attendance_present !== null && (
                        <span className="text-slate-400"> ({s.erp_attendance_present}/{s.erp_attendance_total})</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      {s.fees_cleared === null ? (
                        <span className="text-slate-400">—</span>
                      ) : s.fees_cleared ? (
                        <span className="text-emerald-700 font-medium">Cleared</span>
                      ) : (
                        <span className="text-rose-700 font-medium">Pending</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-700">{s.library_dues === null ? '—' : inr(s.library_dues)}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">{s.hostel_dues === null ? '—' : inr(s.hostel_dues)}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">{s.transport_dues === null ? '—' : inr(s.transport_dues)}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">{s.other_dues === null ? '—' : inr(s.other_dues)}</td>
                    <td className={`px-4 py-2.5 text-right font-semibold ${s.total_dues > 0 ? 'text-rose-700' : 'text-slate-700'}`}>
                      {inr(s.total_dues)}
                    </td>
                    <td className="px-4 py-2.5"><DataBadge status={s.data_status} /></td>
                    <td className="px-4 py-2.5"><StageBadge stage={s.tg_stage} /></td>
                    <td className="px-2 py-2.5 text-slate-300"><ChevronRight size={14} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-[10px] text-slate-400">
        Source: central database. “Missing” means no TG-owned record exists yet; upload the TG workbook or ask the
        assigned TG to synchronize it. Subject academic eligibility is derived from faculty data and shown in the detail view.
      </p>

      {/* ---------------------------------------------------- detail drawer --- */}
      {detailId && (
        <div className="fixed inset-0 z-40">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => { setDetailId(null); setDetail(null); }} />
          <aside className="absolute right-0 top-0 h-full w-full max-w-xl bg-white shadow-2xl overflow-y-auto">
            <div className="sticky top-0 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-slate-900">{detail?.student.full_name ?? 'Student detail'}</div>
                <div className="text-[10px] text-slate-500">
                  {detail
                    ? `${detail.student.enrollment_number} · Section ${detail.student.section_name} · ${detail.student.semester_name}`
                    : 'Loading…'}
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <DataBadge status={detail.tg_record?.data_status ?? 'MISSING'} />
                  <StageBadge stage={detail.tg_clearance?.tg_stage ?? 'NOT_STARTED'} />
                </div>

                {detail.tg_clearance?.stale_reason && (
                  <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2 text-[11px]">
                    <span className="font-semibold">Stale clearance:</span> {detail.tg_clearance.stale_reason}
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
                    <div className={`text-sm font-semibold ${
                      detail.tg_record?.fees_cleared === true ? 'text-emerald-700'
                        : detail.tg_record?.fees_cleared === false ? 'text-rose-700' : 'text-slate-900'
                    }`}>
                      {detail.tg_record?.fees_cleared === null || detail.tg_record?.fees_cleared === undefined
                        ? '—' : detail.tg_record.fees_cleared ? 'Cleared' : 'Pending'}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-lg px-3 py-2">
                    <div className="text-[9px] uppercase tracking-wide text-slate-500">Total dues</div>
                    <div className={`text-sm font-semibold ${(detail.tg_record?.total_dues ?? 0) > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                      {inr(detail.tg_record?.total_dues ?? 0)}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-lg px-3 py-2">
                    <div className="text-[9px] uppercase tracking-wide text-slate-500">Subjects</div>
                    <div className="text-sm font-semibold text-slate-900">{detail.summary.subjects_total}</div>
                    <div className="text-[9px] text-slate-400">{detail.summary.faculty_forwarded} forwarded</div>
                  </div>
                </div>

                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1.5">Dues breakdown</div>
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-[11px]">
                      <tbody className="divide-y divide-slate-100">
                        {[
                          ['Library', detail.tg_record?.library_dues],
                          ['Hostel', detail.tg_record?.hostel_dues],
                          ['Transport', detail.tg_record?.transport_dues],
                          ['Other', detail.tg_record?.other_dues],
                        ].map(([label, value]) => (
                          <tr key={label as string}>
                            <td className="px-3 py-2 text-slate-600">{label}</td>
                            <td className="px-3 py-2 text-right font-medium text-slate-900">
                              {value === null || value === undefined ? '—' : inr(money(value))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {detail.tg_record?.tg_remarks && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    <div className="text-[9px] uppercase tracking-wide text-slate-500 font-semibold">TG remarks</div>
                    <div className="text-xs text-slate-800 mt-0.5">{detail.tg_record.tg_remarks}</div>
                  </div>
                )}

                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1.5">
                    Subject clearance
                  </div>
                  {detail.subjects.length === 0 ? (
                    <div className="text-xs text-slate-400">No subject clearance rows yet.</div>
                  ) : (
                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 text-slate-500">
                          <tr>
                            <th className="text-left font-medium px-3 py-2">Subject</th>
                            <th className="text-left font-medium px-3 py-2">Faculty stage</th>
                            <th className="text-left font-medium px-3 py-2">Eligibility</th>
                            <th className="text-right font-medium px-3 py-2">Att.</th>
                            <th className="text-right font-medium px-3 py-2">MST</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {detail.subjects.map((s) => (
                            <tr key={s.subject_code}>
                              <td className="px-3 py-2 text-slate-700">{s.subject_code}</td>
                              <td className="px-3 py-2"><StageBadge stage={s.faculty_stage} /></td>
                              <td className="px-3 py-2 text-slate-600">{s.eligibility_status ?? 'not evaluated'}</td>
                              <td className="px-3 py-2 text-right text-slate-700">
                                {s.attendance_pct === null || s.attendance_pct === undefined ? '—' : `${Number(s.attendance_pct)}%`}
                              </td>
                              <td className="px-3 py-2 text-right text-slate-700">
                                {s.mst_final_marks === null || s.mst_final_marks === undefined ? '—' : Number(s.mst_final_marks)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {detail.summary.subject_stale > 0 && (
                    <p className="text-[10px] text-amber-700 mt-1.5">
                      {detail.summary.subject_stale} subject clearance(s) marked stale after source data changes.
                    </p>
                  )}
                </div>

                <div className="border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                      TG clearance action
                    </div>
                    <StageBadge stage={stage} />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10px]">
                    {[
                      { label: 'TG data complete', ok: dataComplete },
                      { label: 'Fees cleared', ok: feesCleared },
                      { label: 'Zero outstanding dues', ok: zeroDues },
                      { label: 'All subject clearances cleared', ok: subjectsCleared },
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

                  {actionError && (
                    <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded px-2.5 py-1.5 text-[10px]">
                      {actionError}
                    </div>
                  )}

                  {stage === 'VERIFIED' && !canForward && (
                    <p className="text-[10px] text-amber-700">
                      Forward unlocks when TG data is complete, fees are cleared, dues are zero and every subject
                      clearance is verified or forwarded with no stale marker.
                    </p>
                  )}
                  {stage === 'BLOCKED' && (
                    <p className="text-[10px] text-rose-700">
                      This TG clearance is blocked. Contact the department office to reopen the case.
                    </p>
                  )}

                  <label className="block text-[10px] font-medium text-slate-600">
                    Remarks (required to return or block)
                  </label>
                  <textarea
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    rows={2}
                    maxLength={2000}
                    placeholder="Explain the decision or what the student must correct…"
                    className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => void runAction('VERIFY')}
                      disabled={actionBusy !== null || !canVerify}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 rounded-lg px-3 py-1.5"
                    >
                      {actionBusy === 'VERIFY' ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                      Verify
                    </button>
                    <button
                      onClick={() => void runAction('FORWARD')}
                      disabled={actionBusy !== null || !canForward}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-lg px-3 py-1.5"
                    >
                      {actionBusy === 'FORWARD' ? <Loader2 size={12} className="animate-spin" /> : <ChevronRight size={12} />}
                      Forward to HOD
                    </button>
                    <button
                      onClick={() => void runAction('RETURN')}
                      disabled={actionBusy !== null || stage === 'BLOCKED'}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 rounded-lg px-3 py-1.5"
                    >
                      {actionBusy === 'RETURN' ? <Loader2 size={12} className="animate-spin" /> : <XCircle size={12} />}
                      Return for correction
                    </button>
                    <button
                      onClick={() => void runAction('BLOCK')}
                      disabled={actionBusy !== null || stage === 'BLOCKED' || stage === 'FORWARDED'}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-800 bg-white hover:bg-rose-50 border border-rose-300 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 rounded-lg px-3 py-1.5"
                    >
                      {actionBusy === 'BLOCK' ? <Loader2 size={12} className="animate-spin" /> : <AlertTriangle size={12} />}
                      Block
                    </button>
                    <span className="text-[9px] text-slate-400">Each transition is written to the audit ledger.</span>
                  </div>
                </div>

                <p className="text-[10px] text-slate-400">
                  TG record last updated {fmtDate(detail.tg_record?.updated_at)} · TG clearance updated {fmtDate(detail.tg_clearance?.updated_at)}.
                </p>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};

export default TgStudentsPage;
