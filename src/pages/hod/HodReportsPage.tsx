import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, BarChart3, BookOpen, CheckCircle2, ChevronLeft, ChevronRight,
  Clock, Download, FileSpreadsheet, FileText, Loader2, RefreshCw, Search,
  ShieldCheck, Users, Wallet,
} from 'lucide-react';
import { api } from '../../api/client';
import { StatCard } from '../../components/common/StatCard';

/* HOD reports & exports — Phase 9.
 * Every figure comes from /api/reports/*. Missing workflow rows are surfaced as
 * PENDING / NOT_STARTED; derived statuses are explicitly labelled as derived.
 * The CSV button downloads the exact filtered report through the authenticated
 * api.download helper (bearer token, not a public link). */

interface SessionInfo { id: string; session_name: string }

interface Summary {
  total: number;
  cleared: number;
  rejected: number;
  returned: number;
  blocked: number;
  in_progress: number;
  not_started: number;
  hod_pending: number;
  fees_cleared: number;
  fees_pending: number;
  fees_unknown: number;
  outstanding_students: number;
  total_dues: number;
  tg_complete: number;
  tg_partial: number;
  tg_missing: number;
  subject_rows: number;
  subject_cleared: number;
  subject_pending: number;
  subject_returned: number;
  subject_blocked: number;
  subject_stale: number;
  eligible: number;
  not_eligible: number;
  eligibility_pending: number;
  not_evaluated: number;
  clearance_rate: number;
  subject_clearance_rate: number;
}

type DerivedStatus =
  'CLEARED' | 'REJECTED' | 'RETURNED_FOR_CORRECTION' | 'BLOCKED' | 'IN_PROGRESS' | 'NOT_STARTED';

interface StudentRow {
  id: string;
  enrollment_number: string;
  full_name: string;
  email: string | null;
  section_id: string;
  section_name: string;
  semester_name: string | null;
  tg_data_status: 'COMPLETE' | 'PARTIAL' | 'MISSING';
  fees_cleared: boolean | null;
  total_dues: number;
  effective_pct: number | null;
  subject_rows: number;
  subject_cleared: number;
  subject_pending: number;
  subject_verified: number;
  subject_forwarded: number;
  subject_returned: number;
  subject_blocked: number;
  subject_stale: number;
  evaluated: number;
  eligible: number;
  not_eligible: number;
  eligibility_pending: number;
  not_evaluated: number;
  tg_stage: string;
  tg_stale_reason: string | null;
  hod_stage: string;
  hod_decided_at: string | null;
  hod_remarks: string | null;
  derived_status: DerivedStatus;
}

interface SectionRow {
  section_id: string;
  section_name: string;
  students: number;
  cleared: number;
  rejected: number;
  returned: number;
  blocked: number;
  hod_pending: number;
  in_progress: number;
  not_started: number;
  outstanding_students: number;
  total_dues: number;
  fees_cleared: number;
  subject_rows: number;
  subject_cleared: number;
  subject_stale: number;
  clearance_rate: number;
  subject_clearance_rate: number;
}

interface SubjectRow {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  section_id: string;
  section_name: string;
  students: number;
  rows: number;
  not_started: number;
  cleared: number;
  verified: number;
  forwarded: number;
  pending: number;
  returned: number;
  blocked: number;
  stale: number;
  eligible: number;
  not_eligible: number;
  eligibility_pending: number;
  faculty_names: string | null;
  completion_pct: number;
  eligibility_pct: number;
}

interface OverviewResponse {
  session: SessionInfo;
  generated_at: string;
  summary: Summary;
  sections: SectionRow[];
  stage_distribution: {
    subject: Record<string, number>;
    tg: Record<string, number>;
    hod: Record<string, number>;
    derived: Record<string, number>;
  };
}

interface StudentsResponse {
  session: SessionInfo;
  generated_at: string;
  students: StudentRow[];
  summary: Summary;
  pagination: { page: number; limit: number; total: number; pages: number };
}

interface Pagination { page: number; limit: number; total: number; pages: number }

type Tab = 'summary' | 'sections' | 'subjects' | 'students';

const TAB_META: Array<{ id: Tab; label: string; icon: React.ElementType }> = [
  { id: 'summary', label: 'Department summary', icon: BarChart3 },
  { id: 'sections', label: 'Sections', icon: Users },
  { id: 'subjects', label: 'Subjects × sections', icon: BookOpen },
  { id: 'students', label: 'Student report & CSV', icon: FileText },
];

const STAGE_LABELS: Record<string, string> = {
  NOT_STARTED: 'Not started',
  DATA_PENDING: 'Data pending',
  DATA_AVAILABLE: 'Data available',
  PENDING_VERIFICATION: 'Pending verification',
  VERIFIED: 'Verified',
  RETURNED_FOR_CORRECTION: 'Returned for correction',
  FORWARDED: 'Forwarded',
  BLOCKED: 'Blocked',
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  FORM_FORWARDED: 'Form forwarded',
  CERTIFICATE_ISSUED: 'Certificate issued',
  CLEARED: 'Cleared',
  IN_PROGRESS: 'In progress',
};

function stageLabel(stage: string): string {
  return STAGE_LABELS[stage] ?? stage.replace(/_/g, ' ').toLowerCase();
}

const DERIVED_META: Record<string, string> = {
  CLEARED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  RETURNED_FOR_CORRECTION: 'bg-amber-50 text-amber-800 border-amber-200',
  BLOCKED: 'bg-rose-100 text-rose-800 border-rose-300',
  IN_PROGRESS: 'bg-blue-50 text-blue-700 border-blue-200',
  NOT_STARTED: 'bg-slate-100 text-slate-600 border-slate-200',
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center rounded-full border font-medium px-2 py-0.5 text-[10px] whitespace-nowrap ${DERIVED_META[status] ?? DERIVED_META.NOT_STARTED}`}>
      {stageLabel(status)}
    </span>
  );
}

const DATA_META: Record<string, string> = {
  COMPLETE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  PARTIAL: 'bg-amber-50 text-amber-800 border-amber-200',
  MISSING: 'bg-slate-100 text-slate-600 border-slate-200',
};

function DataBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center rounded-full border font-medium px-2 py-0.5 text-[10px] ${DATA_META[status] ?? DATA_META.MISSING}`}>
      {stageLabel(status)}
    </span>
  );
}

function inr(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value);
}

function pct(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${value}%`;
}

function fmtDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

const MiniStat: React.FC<{ label: string; value: React.ReactNode; tone?: string }> = ({ label, value, tone }) => (
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
    <div className={`text-lg font-semibold leading-tight mt-0.5 ${tone ?? 'text-slate-900'}`}>{value}</div>
  </div>
);

const RateBar: React.FC<{ label: string; value: number; tone: string }> = ({ label, value, tone }) => (
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
    <div className="flex items-baseline justify-between">
      <span className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</span>
      <span className="text-sm font-semibold text-slate-900">{value}%</span>
    </div>
    <div className="mt-2 h-2 rounded-full bg-slate-100 overflow-hidden">
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  </div>
);

const StagePanel: React.FC<{ title: string; stages: Record<string, number>; total: number }> = ({ title, stages, total }) => {
  const rows = Object.entries(stages);
  return (
    <section className="bg-white border border-slate-200 rounded-xl p-4">
      <div className="flex items-center justify-between mb-2.5">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <span className="text-[10px] text-slate-400">{total} row(s)</span>
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-400">No rows yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map(([stage, n]) => (
            <li key={stage} className="flex items-center justify-between text-xs">
              <span className="text-slate-600">{stageLabel(stage)}</span>
              <span className={`font-semibold ${n > 0 ? 'text-slate-900' : 'text-slate-300'}`}>{n}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export const HodReportsPage: React.FC = () => {
  const [tab, setTab] = useState<Tab>('summary');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [sections, setSections] = useState<SectionRow[] | null>(null);
  const [subjects, setSubjects] = useState<SubjectRow[] | null>(null);
  const [students, setStudents] = useState<StudentsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);

  // Student report filters.
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [hodStage, setHodStage] = useState('');
  const [tgStage, setTgStage] = useState('');
  const [dataFilter, setDataFilter] = useState('');
  const [duesFilter, setDuesFilter] = useState('');
  const [staleOnly, setStaleOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Subject report client-side filters.
  const [subjectSearch, setSubjectSearch] = useState('');
  const [subjectSection, setSubjectSection] = useState('');

  const load = useCallback(async (target: Tab) => {
    setLoading(true);
    setError(null);
    try {
      if (target === 'summary') {
        setOverview(await api.get<OverviewResponse>('/api/reports/overview'));
      } else if (target === 'sections') {
        const res = await api.get<{ sections: SectionRow[] }>('/api/reports/sections');
        setSections(res.sections);
      } else if (target === 'subjects') {
        const res = await api.get<{ subjects: SubjectRow[] }>('/api/reports/subjects');
        setSubjects(res.subjects);
      } else {
        const params = new URLSearchParams();
        if (q) params.set('q', q);
        if (sectionId) params.set('sectionId', sectionId);
        if (hodStage) params.set('hodStage', hodStage);
        if (tgStage) params.set('tgStage', tgStage);
        if (dataFilter) params.set('data', dataFilter);
        if (duesFilter) params.set('dues', duesFilter);
        if (staleOnly) params.set('stale', 'true');
        params.set('page', String(page));
        params.set('limit', String(pageSize));
        setStudents(await api.get<StudentsResponse>(`/api/reports/students?${params.toString()}`));
      }
    } catch (err: any) {
      setError(err?.message || 'Could not load the report.');
    } finally {
      setLoading(false);
    }
  }, [q, sectionId, hodStage, tgStage, dataFilter, duesFilter, staleOnly, page, pageSize]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => { void load(tab); }, [tab, load]);

  const sectionOptions = useMemo(
    () => (overview?.sections ?? sections ?? []).map((s) => ({ id: s.section_id, name: s.section_name })),
    [overview, sections]
  );

  const filteredSubjects = useMemo(() => {
    let rows = subjects ?? [];
    const needle = subjectSearch.trim().toLowerCase();
    if (needle) {
      rows = rows.filter((s) =>
        s.subject_code.toLowerCase().includes(needle)
        || s.subject_name.toLowerCase().includes(needle)
        || (s.faculty_names ?? '').toLowerCase().includes(needle)
      );
    }
    if (subjectSection) rows = rows.filter((s) => s.section_id === subjectSection);
    return rows;
  }, [subjects, subjectSearch, subjectSection]);

  const downloadCsv = async () => {
    setDownloading(true);
    setError(null);
    setDownloadNotice(null);
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (sectionId) params.set('sectionId', sectionId);
      if (hodStage) params.set('hodStage', hodStage);
      if (tgStage) params.set('tgStage', tgStage);
      if (dataFilter) params.set('data', dataFilter);
      if (duesFilter) params.set('dues', duesFilter);
      if (staleOnly) params.set('stale', 'true');
      const qs = params.toString();
      const filename = await api.download(
        `/api/reports/export/students.csv${qs ? `?${qs}` : ''}`,
        'no-dues-students.csv'
      );
      setDownloadNotice(`Downloaded ${filename} — matches the current filters (all pages).`);
    } catch (err: any) {
      setError(err?.message || 'The CSV export failed.');
    } finally {
      setDownloading(false);
    }
  };

  const s = overview?.summary;
  const studentSummary = students?.summary;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <BarChart3 size={20} className="text-blue-600" />
            Reports &amp; Exports
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            HOD-only · read-only reporting from the central database
            {overview ? ` · active session ${overview.session.session_name}` : ''}
            {overview ? ` · generated ${fmtDateTime(overview.generated_at)}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/hod/audit"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3 py-2"
          >
            <ShieldCheck size={14} /> Audit trail
          </Link>
          <Link
            to="/hod/excel"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3 py-2"
          >
            <FileSpreadsheet size={14} /> Excel Sync
          </Link>
          <button
            onClick={() => void load(tab)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-lg px-3 py-2 disabled:opacity-60"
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
      {downloadNotice && (
        <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-4 py-3 text-xs">
          <CheckCircle2 size={15} className="mt-0.5" /> {downloadNotice}
          <button className="ml-auto text-emerald-500" onClick={() => setDownloadNotice(null)}>Dismiss</button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-px">
        {TAB_META.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-t-lg border-b-2 ${
                active
                  ? 'text-blue-700 border-blue-600 bg-blue-50/60'
                  : 'text-slate-500 border-transparent hover:text-slate-800 hover:bg-slate-50'
              }`}
            >
              <Icon size={14} /> {item.label}
            </button>
          );
        })}
      </div>

      {loading && !overview && !sections && !subjects && !students ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-10 justify-center">
          <Loader2 size={16} className="animate-spin" /> Loading report data…
        </div>
      ) : (
        <>
          {/* ------------------------------------------------------ summary --- */}
          {tab === 'summary' && (
            !overview ? (
              <div className="bg-white border border-slate-200 rounded-xl px-5 py-10 text-center text-sm text-slate-600">
                No report data available.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                  <StatCard
                    title="Active students"
                    value={s?.total ?? 0}
                    subValue={`${overview.sections.length} sections`}
                    subValueColor="blue"
                    icon={<Users size={20} />}
                    iconBg="bg-blue-50"
                    iconColor="text-blue-600"
                  />
                  <StatCard
                    title="Cleared students"
                    value={s?.cleared ?? 0}
                    subValue={`${s?.clearance_rate ?? 0}% clearance`}
                    subValueColor="green"
                    icon={<CheckCircle2 size={20} />}
                    iconBg="bg-emerald-50"
                    iconColor="text-emerald-600"
                  />
                  <StatCard
                    title="In progress"
                    value={s?.in_progress ?? 0}
                    subValue={`${s?.not_started ?? 0} not started`}
                    subValueColor="amber"
                    icon={<Clock size={20} />}
                    iconBg="bg-amber-50"
                    iconColor="text-amber-600"
                  />
                  <StatCard
                    title="Outstanding dues"
                    value={`₹ ${inr(s?.total_dues ?? 0)}`}
                    subValue={`${s?.outstanding_students ?? 0} student(s)`}
                    subValueColor={(s?.outstanding_students ?? 0) > 0 ? 'red' : 'green'}
                    icon={<Wallet size={20} />}
                    iconBg="bg-rose-50"
                    iconColor="text-rose-600"
                  />
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
                  <MiniStat label="HOD pending" value={s?.hod_pending ?? 0} tone="text-amber-700" />
                  <MiniStat label="Approved" value={s?.cleared ?? 0} tone="text-emerald-700" />
                  <MiniStat label="Rejected" value={s?.rejected ?? 0} tone="text-rose-700" />
                  <MiniStat label="Returned" value={s?.returned ?? 0} tone="text-amber-700" />
                  <MiniStat label="Blocked" value={s?.blocked ?? 0} tone="text-rose-800" />
                  <MiniStat label="Stale subjects" value={s?.subject_stale ?? 0} tone={(s?.subject_stale ?? 0) > 0 ? 'text-rose-700' : 'text-slate-900'} />
                  <MiniStat label="Fees cleared" value={s?.fees_cleared ?? 0} tone="text-emerald-700" />
                  <MiniStat label="Fees pending" value={s?.fees_pending ?? 0} tone="text-rose-700" />
                  <MiniStat label="Fees unknown" value={s?.fees_unknown ?? 0} tone="text-slate-500" />
                  <MiniStat label="TG data complete" value={s?.tg_complete ?? 0} tone="text-emerald-700" />
                  <MiniStat label="TG data partial" value={s?.tg_partial ?? 0} tone="text-amber-700" />
                  <MiniStat label="TG data missing" value={s?.tg_missing ?? 0} tone="text-slate-500" />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                  <RateBar label="Student clearance rate" value={s?.clearance_rate ?? 0} tone="bg-emerald-500" />
                  <RateBar label="Subject clearance rate" value={s?.subject_clearance_rate ?? 0} tone="bg-blue-500" />
                  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">Subject rows cleared</div>
                    <div className="text-lg font-semibold text-slate-900 mt-0.5">
                      {s?.subject_cleared ?? 0} <span className="text-xs font-normal text-slate-500">of {s?.subject_rows ?? 0}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1">
                      {s?.subject_pending ?? 0} pending · {s?.subject_returned ?? 0} returned · {s?.subject_blocked ?? 0} blocked
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">Eligibility results</div>
                    <div className="text-lg font-semibold text-slate-900 mt-0.5">
                      {s?.eligible ?? 0} <span className="text-xs font-normal text-slate-500">eligible</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1">
                      {s?.not_eligible ?? 0} not eligible · {s?.eligibility_pending ?? 0} data pending · {s?.not_evaluated ?? 0} not evaluated
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-3">
                  <StagePanel title="Derived student status" stages={overview.stage_distribution.derived} total={overview.summary.total} />
                  <StagePanel title="HOD approval stages" stages={overview.stage_distribution.hod} total={overview.summary.total} />
                  <StagePanel title="TG clearance stages" stages={overview.stage_distribution.tg} total={overview.summary.total} />
                  <StagePanel title="Subject clearance stages" stages={overview.stage_distribution.subject} total={overview.summary.subject_rows} />
                </div>

                <p className="text-[10px] text-slate-400">
                  Derived status is computed from the authoritative HOD stage plus TG and subject progress; it is never
                  written back to the database. Every count includes all 151 active students, including those with no
                  workflow rows (shown as PENDING / NOT_STARTED).
                </p>
              </div>
            )
          )}

          {/* ----------------------------------------------------- sections --- */}
          {tab === 'sections' && (
            !sections ? (
              <div className="bg-white border border-slate-200 rounded-xl px-5 py-10 text-center text-sm text-slate-600">
                {loading ? 'Loading section aggregates…' : 'No section data available.'}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                  {sections.map((row) => (
                    <div key={row.section_id} className="bg-white border border-slate-200 rounded-xl px-4 py-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-slate-900">Section {row.section_name}</span>
                        <span className="text-[10px] text-slate-500">{row.students} students</span>
                      </div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-xl font-bold text-slate-900">{row.cleared}</span>
                        <span className="text-[11px] text-slate-500">cleared · {row.clearance_rate}%</span>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-1">
                        {row.in_progress} in progress · {row.not_started} not started · {row.hod_pending} HOD pending
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {row.subject_cleared}/{row.subject_rows} subject rows cleared · {row.subject_stale} stale
                      </div>
                    </div>
                  ))}
                </div>

                <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-slate-900">Section aggregates</h2>
                    <span className="text-[11px] text-slate-500">Department totals recomputed from the exact student report rows</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="text-left font-medium px-4 py-2.5">Section</th>
                          <th className="text-right font-medium px-3 py-2.5">Students</th>
                          <th className="text-right font-medium px-3 py-2.5">Cleared</th>
                          <th className="text-right font-medium px-3 py-2.5">Rate</th>
                          <th className="text-right font-medium px-3 py-2.5">In progress</th>
                          <th className="text-right font-medium px-3 py-2.5">Not started</th>
                          <th className="text-right font-medium px-3 py-2.5">HOD pending</th>
                          <th className="text-right font-medium px-3 py-2.5">Rejected</th>
                          <th className="text-right font-medium px-3 py-2.5">Returned</th>
                          <th className="text-right font-medium px-3 py-2.5">Blocked</th>
                          <th className="text-right font-medium px-3 py-2.5">Fees cleared</th>
                          <th className="text-right font-medium px-3 py-2.5">Outstanding</th>
                          <th className="text-right font-medium px-3 py-2.5">Dues (₹)</th>
                          <th className="text-right font-medium px-3 py-2.5">Subject rows</th>
                          <th className="text-right font-medium px-3 py-2.5">Rows cleared</th>
                          <th className="text-right font-medium px-3 py-2.5">Subject rate</th>
                          <th className="text-right font-medium px-3 py-2.5">Stale</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sections.map((row) => (
                          <tr key={row.section_id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2.5 font-semibold text-slate-800">{row.section_name}</td>
                            <td className="px-3 py-2.5 text-right text-slate-700">{row.students}</td>
                            <td className="px-3 py-2.5 text-right text-emerald-700 font-medium">{row.cleared}</td>
                            <td className="px-3 py-2.5 text-right text-slate-700">{row.clearance_rate}%</td>
                            <td className="px-3 py-2.5 text-right text-blue-700">{row.in_progress}</td>
                            <td className="px-3 py-2.5 text-right text-slate-500">{row.not_started}</td>
                            <td className="px-3 py-2.5 text-right text-amber-700">{row.hod_pending}</td>
                            <td className="px-3 py-2.5 text-right text-rose-700">{row.rejected}</td>
                            <td className="px-3 py-2.5 text-right text-amber-700">{row.returned}</td>
                            <td className="px-3 py-2.5 text-right text-rose-800">{row.blocked}</td>
                            <td className="px-3 py-2.5 text-right text-emerald-700">{row.fees_cleared}</td>
                            <td className="px-3 py-2.5 text-right text-rose-700">{row.outstanding_students}</td>
                            <td className="px-3 py-2.5 text-right font-medium text-slate-800">{inr(row.total_dues)}</td>
                            <td className="px-3 py-2.5 text-right text-slate-700">{row.subject_rows}</td>
                            <td className="px-3 py-2.5 text-right text-emerald-700">{row.subject_cleared}</td>
                            <td className="px-3 py-2.5 text-right text-slate-700">{row.subject_clearance_rate}%</td>
                            <td className={`px-3 py-2.5 text-right ${row.subject_stale > 0 ? 'text-rose-700 font-semibold' : 'text-slate-400'}`}>
                              {row.subject_stale}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            )
          )}

          {/* ----------------------------------------------------- subjects --- */}
          {tab === 'subjects' && (
            !subjects ? (
              <div className="bg-white border border-slate-200 rounded-xl px-5 py-10 text-center text-sm text-slate-600">
                {loading ? 'Loading subject report…' : 'No subject data available.'}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      value={subjectSearch}
                      onChange={(e) => setSubjectSearch(e.target.value)}
                      placeholder="Search subject or faculty…"
                      className="text-xs border border-slate-300 rounded-lg pl-8 pr-3 py-2 bg-white w-64 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                  </div>
                  <select
                    value={subjectSection}
                    onChange={(e) => setSubjectSection(e.target.value)}
                    className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  >
                    <option value="">All sections</option>
                    {sectionOptions.map((option) => (
                      <option key={option.id} value={option.id}>Section {option.name}</option>
                    ))}
                  </select>
                  <span className="text-[11px] text-slate-500">
                    {filteredSubjects.length} of {subjects.length} subject-section pairs
                  </span>
                </div>

                <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="text-left font-medium px-4 py-2.5">Subject</th>
                          <th className="text-left font-medium px-3 py-2.5">Section</th>
                          <th className="text-left font-medium px-3 py-2.5">Faculty</th>
                          <th className="text-right font-medium px-3 py-2.5">Students</th>
                          <th className="text-right font-medium px-3 py-2.5">Rows</th>
                          <th className="text-right font-medium px-3 py-2.5">Not started</th>
                          <th className="text-right font-medium px-3 py-2.5">Pending</th>
                          <th className="text-right font-medium px-3 py-2.5">Cleared</th>
                          <th className="text-right font-medium px-3 py-2.5">Completion</th>
                          <th className="text-right font-medium px-3 py-2.5">Verified</th>
                          <th className="text-right font-medium px-3 py-2.5">Forwarded</th>
                          <th className="text-right font-medium px-3 py-2.5">Returned</th>
                          <th className="text-right font-medium px-3 py-2.5">Blocked</th>
                          <th className="text-right font-medium px-3 py-2.5">Stale</th>
                          <th className="text-right font-medium px-3 py-2.5">Eligible</th>
                          <th className="text-right font-medium px-3 py-2.5">Not eligible</th>
                          <th className="text-right font-medium px-3 py-2.5">Elig. pending</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredSubjects.map((row) => (
                          <tr key={`${row.subject_id}-${row.section_id}`} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-slate-800">{row.subject_code}</div>
                              <div className="text-slate-400 max-w-[220px] truncate">{row.subject_name}</div>
                            </td>
                            <td className="px-3 py-2.5 text-slate-600">{row.section_name}</td>
                            <td className="px-3 py-2.5 text-slate-500 max-w-[180px] truncate">{row.faculty_names ?? '—'}</td>
                            <td className="px-3 py-2.5 text-right text-slate-700">{row.students}</td>
                            <td className="px-3 py-2.5 text-right text-slate-700">{row.rows}</td>
                            <td className="px-3 py-2.5 text-right text-slate-500">{row.not_started}</td>
                            <td className="px-3 py-2.5 text-right text-amber-700">{row.pending}</td>
                            <td className="px-3 py-2.5 text-right text-emerald-700 font-medium">{row.cleared}</td>
                            <td className="px-3 py-2.5 text-right text-slate-700">{row.completion_pct}%</td>
                            <td className="px-3 py-2.5 text-right text-emerald-700">{row.verified}</td>
                            <td className="px-3 py-2.5 text-right text-blue-700">{row.forwarded}</td>
                            <td className="px-3 py-2.5 text-right text-amber-700">{row.returned}</td>
                            <td className="px-3 py-2.5 text-right text-rose-800">{row.blocked}</td>
                            <td className={`px-3 py-2.5 text-right ${row.stale > 0 ? 'text-rose-700 font-semibold' : 'text-slate-400'}`}>
                              {row.stale}
                            </td>
                            <td className="px-3 py-2.5 text-right text-emerald-700">{row.eligible}</td>
                            <td className="px-3 py-2.5 text-right text-rose-700">{row.not_eligible}</td>
                            <td className="px-3 py-2.5 text-right text-amber-700">{row.eligibility_pending}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
                <p className="text-[10px] text-slate-400">
                  Completion = cleared subject rows ÷ active students in the section. Rows not yet created for a
                  student surface as “Not started” rather than being omitted.
                </p>
              </div>
            )
          )}

          {/* ----------------------------------------------------- students --- */}
          {tab === 'students' && (
            <div className="space-y-3">
              <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search enrollment or name…"
                      className="text-xs border border-slate-300 rounded-lg pl-8 pr-3 py-2 bg-white w-60 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                  </div>
                  <select
                    value={sectionId}
                    onChange={(e) => { setSectionId(e.target.value); setPage(1); }}
                    className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  >
                    <option value="">All sections</option>
                    {sectionOptions.map((option) => (
                      <option key={option.id} value={option.id}>Section {option.name}</option>
                    ))}
                  </select>
                  <select
                    value={hodStage}
                    onChange={(e) => { setHodStage(e.target.value); setPage(1); }}
                    className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  >
                    <option value="">All HOD stages</option>
                    <option value="PENDING">Pending</option>
                    <option value="APPROVED">Approved</option>
                    <option value="REJECTED">Rejected</option>
                    <option value="RETURNED_FOR_CORRECTION">Returned for correction</option>
                    <option value="BLOCKED">Blocked</option>
                    <option value="FORM_FORWARDED">Form forwarded</option>
                    <option value="CERTIFICATE_ISSUED">Certificate issued</option>
                  </select>
                  <select
                    value={tgStage}
                    onChange={(e) => { setTgStage(e.target.value); setPage(1); }}
                    className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  >
                    <option value="">All TG stages</option>
                    <option value="NOT_STARTED">Not started</option>
                    <option value="PENDING_VERIFICATION">Pending verification</option>
                    <option value="VERIFIED">Verified</option>
                    <option value="RETURNED_FOR_CORRECTION">Returned for correction</option>
                    <option value="FORWARDED">Forwarded</option>
                    <option value="BLOCKED">Blocked</option>
                  </select>
                  <select
                    value={dataFilter}
                    onChange={(e) => { setDataFilter(e.target.value); setPage(1); }}
                    className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  >
                    <option value="">All TG data</option>
                    <option value="COMPLETE">Complete</option>
                    <option value="PARTIAL">Partial</option>
                    <option value="MISSING">Missing</option>
                  </select>
                  <select
                    value={duesFilter}
                    onChange={(e) => { setDuesFilter(e.target.value); setPage(1); }}
                    className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  >
                    <option value="">All dues</option>
                    <option value="OUTSTANDING">Outstanding only</option>
                    <option value="CLEARED">Fees cleared &amp; zero dues</option>
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                    <input
                      type="checkbox"
                      checked={staleOnly}
                      onChange={(e) => { setStaleOnly(e.target.checked); setPage(1); }}
                      className="rounded border-slate-300"
                    />
                    Stale only
                  </label>
                  <button
                    onClick={() => void downloadCsv()}
                    disabled={downloading}
                    className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-lg px-3 py-2"
                  >
                    {downloading ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                    Export CSV
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500">
                  <span className="inline-flex items-center gap-1"><FileText size={11} /> The export contains every filtered row, not just this page.</span>
                  {studentSummary && (
                    <span>
                      Filtered: {studentSummary.total} students · {studentSummary.cleared} cleared · {studentSummary.rejected} rejected ·{' '}
                      {studentSummary.returned} returned · {studentSummary.blocked} blocked · {studentSummary.in_progress} in progress ·{' '}
                      {studentSummary.not_started} not started
                    </span>
                  )}
                </div>
              </div>

              {!students ? (
                <div className="bg-white border border-slate-200 rounded-xl px-5 py-10 text-center text-sm text-slate-600">
                  {loading ? 'Loading student report…' : 'No student report data available.'}
                </div>
              ) : (
                <>
                  <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 text-slate-500">
                          <tr>
                            <th className="text-left font-medium px-4 py-2.5">Enrollment</th>
                            <th className="text-left font-medium px-3 py-2.5">Student</th>
                            <th className="text-left font-medium px-3 py-2.5">Section</th>
                            <th className="text-left font-medium px-3 py-2.5">TG data</th>
                            <th className="text-right font-medium px-3 py-2.5">Fees</th>
                            <th className="text-right font-medium px-3 py-2.5">Dues (₹)</th>
                            <th className="text-right font-medium px-3 py-2.5">ERP %</th>
                            <th className="text-right font-medium px-3 py-2.5">Subjects</th>
                            <th className="text-left font-medium px-3 py-2.5">TG stage</th>
                            <th className="text-left font-medium px-3 py-2.5">HOD stage</th>
                            <th className="text-left font-medium px-3 py-2.5">Derived status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {students.students.map((row) => (
                            <tr key={row.id} className="hover:bg-slate-50/70">
                              <td className="px-4 py-2.5 font-semibold text-slate-800 whitespace-nowrap">{row.enrollment_number}</td>
                              <td className="px-3 py-2.5 text-slate-700">
                                <div>{row.full_name}</div>
                                <div className="text-[10px] text-slate-400">{row.email ?? '—'}</div>
                              </td>
                              <td className="px-3 py-2.5 text-slate-600">{row.section_name}</td>
                              <td className="px-3 py-2.5"><DataBadge status={row.tg_data_status} /></td>
                              <td className="px-3 py-2.5 text-right">
                                <span className={
                                  row.fees_cleared === true
                                    ? 'text-emerald-700 font-medium'
                                    : row.fees_cleared === false
                                      ? 'text-rose-700 font-medium'
                                      : 'text-slate-400'
                                }>
                                  {row.fees_cleared === null ? 'Unknown' : row.fees_cleared ? 'Cleared' : 'Pending'}
                                </span>
                              </td>
                              <td className={`px-3 py-2.5 text-right ${row.total_dues > 0 ? 'text-rose-700 font-semibold' : 'text-slate-500'}`}>
                                {inr(row.total_dues)}
                              </td>
                              <td className="px-3 py-2.5 text-right text-slate-700">{row.effective_pct === null ? '—' : `${row.effective_pct}%`}</td>
                              <td className="px-3 py-2.5 text-right text-slate-700">
                                <span className={row.subject_cleared === row.subject_rows && row.subject_rows > 0 ? 'text-emerald-700 font-medium' : ''}>
                                  {row.subject_cleared}/{row.subject_rows}
                                </span>
                                {row.subject_stale > 0 && (
                                  <span className="ml-1 text-rose-600" title={`${row.subject_stale} stale subject clearance(s)`}>⚠</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5"><StatusBadge status={row.tg_stage} /></td>
                              <td className="px-3 py-2.5"><StatusBadge status={row.hod_stage} /></td>
                              <td className="px-3 py-2.5"><StatusBadge status={row.derived_status} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] text-slate-500">
                      Page {students.pagination.page} of {Math.max(1, students.pagination.pages)} ·{' '}
                      {students.pagination.total === 0
                        ? '0 students'
                        : `${(students.pagination.page - 1) * students.pagination.limit + 1}–${Math.min(
                            students.pagination.page * students.pagination.limit,
                            students.pagination.total
                          )} of ${students.pagination.total}`}
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={pageSize}
                        onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                        className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
                      >
                        <option value={25}>25 / page</option>
                        <option value={50}>50 / page</option>
                        <option value={100}>100 / page</option>
                      </select>
                      <button
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        disabled={students.pagination.page <= 1 || loading}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg px-2.5 py-1.5"
                      >
                        <ChevronLeft size={13} /> Previous
                      </button>
                      <button
                        onClick={() => setPage((p) => p + 1)}
                        disabled={students.pagination.page >= students.pagination.pages || loading}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg px-2.5 py-1.5"
                      >
                        Next <ChevronRight size={13} />
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Derived status overrides: HOD APPROVED/FORM_FORWARDED/CERTIFICATE_ISSUED → Cleared; HOD REJECTED →
                    Rejected; HOD/TG blocked → Blocked. Export buttons always use the authenticated endpoint.
                  </p>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default HodReportsPage;
