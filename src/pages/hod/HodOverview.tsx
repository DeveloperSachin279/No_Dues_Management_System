import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, Award, BarChart3, BookOpen, CheckCircle2, ChevronDown, ChevronUp,
  Clock, Download, FileSpreadsheet, FileText, Filter, GraduationCap, Layers, Loader2,
  PieChart as PieChartIcon, RefreshCw, Send, ShieldAlert, ShieldCheck, Sparkles, TrendingUp,
  UserCheck, UserPlus, Users, Wallet, XCircle,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
  CartesianGrid,
} from 'recharts';
import { api } from '../../api/client';
import { StatCard } from '../../components/common/StatCard';
import { RegisterFacultyModal } from './RegisterFacultyModal';

/* HOD department overview — live aggregates from /api/hod/overview.
 * Rich analytics, interactive visual charts, and department clearance pipeline. */

interface SectionRow {
  id: string;
  name: string;
  semester_number?: number;
  semester_name?: string | null;
  students: number;
  tg_entered: number;
  tg_complete: number;
  tg_partial: number;
  tg_missing: number;
  outstanding: number;
  total_dues: number;
  avg_erp_pct: number | null;
  verified_rows: number;
  forwarded_rows: number;
  returned_rows: number;
  stale_rows: number;
}

interface SubjectRow {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  section_id: string;
  section_name: string;
  semester_name: string;
  faculty_count: number;
  students: number;
  evaluated: number;
  eligible: number;
  not_eligible: number;
  data_pending: number;
  not_evaluated: number;
  stale_rows: number;
  verified_rows: number;
  forwarded_rows: number;
}

interface FacultyRow {
  faculty_id: string;
  employee_id: string;
  full_name: string;
  email: string;
  designation: string;
  subjects: number;
  sections: number;
  students: number;
  eligible: number;
  not_eligible: number;
  data_pending: number;
  stale_rows: number;
  verified_rows: number;
  forwarded_rows: number;
  tg_sections: number;
  tg_explicit_students: number;
  tg_students: number;
}

interface OverviewResponse {
  session: { id: string; name: string };
  selected_semester?: number | null;
  min_attendance_pct?: number;
  available_semesters?: Array<{ semester_number: number; name: string; students: number }>;
  totals: {
    students: number;
    faculty: number;
    subjects: number;
    sections: number;
    tg_entered: number;
    tg_complete: number;
    tg_partial: number;
    tg_missing: number;
    fees_cleared: number;
    outstanding: number;
    total_dues: number;
    avg_erp_pct: number | null;
    with_remarks: number;
    evaluated: number;
    eligible: number;
    not_eligible: number;
    data_pending: number;
    not_evaluated: number;
    subject_clearance_rows: number;
    stale_clearances: number;
    pipeline_approved?: number;
    pipeline_forwarded_to_hod?: number;
    pipeline_in_tg_review?: number;
    pipeline_returned_or_blocked?: number;
    pipeline_awaiting?: number;
    tg_stages: Record<string, number>;
    faculty_stages: Record<string, number>;
    hod_stages: Record<string, number>;
  };
  sections: SectionRow[];
  subjects: SubjectRow[];
  faculty: FacultyRow[];
}

function inr(value: number | null | undefined): string {
  if (value === null || value === undefined) return '0';
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value);
}

function pctText(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${value}%`;
}

const MiniStat: React.FC<{ label: string; value: React.ReactNode; tone?: string; sub?: string }> = ({
  label, value, tone, sub,
}) => (
  <div className="bg-white border border-slate-200/90 rounded-xl px-4 py-3 shadow-2xs hover:border-slate-300 transition-all">
    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">{label}</div>
    <div className={`text-lg font-bold leading-tight mt-0.5 ${tone ?? 'text-slate-900'}`}>{value}</div>
    {sub && <div className="text-[10px] text-slate-400 mt-0.5">{sub}</div>}
  </div>
);

// Sleek Custom Tooltip for Recharts
const CustomChartTooltip: React.FC<any> = ({ active, payload, label }) => {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="bg-white/95 backdrop-blur-xs border border-slate-200 shadow-md rounded-xl p-3 text-xs z-50 min-w-[160px]">
      <div className="font-bold text-slate-800 pb-1.5 mb-1.5 border-b border-slate-100 flex items-center justify-between">
        <span>{label}</span>
      </div>
      <div className="space-y-1">
        {payload.map((item: any, idx: number) => (
          <div key={idx} className="flex items-center justify-between gap-3 text-[11px]">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color || item.fill }} />
              <span className="text-slate-600">{item.name}:</span>
            </div>
            <strong className="text-slate-900 font-bold">{item.value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
};

export const HodOverview: React.FC = () => {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [showSubjectMatrix, setShowSubjectMatrix] = useState(false);
  const [chartViewMode, setChartViewMode] = useState<'SECTIONS' | 'SUBJECTS'>('SECTIONS');
  const [semesterFilter, setSemesterFilter] = useState<string>('');

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (semesterFilter) qs.set('semester', semesterFilter);
      if (forceRefresh) qs.set('refresh', '1');
      const q = qs.toString() ? `?${qs.toString()}` : '';
      setData(await api.get<OverviewResponse>(`/api/hod/overview${q}`));
    } catch (err: any) {
      setError(err?.message || 'Could not load the department overview.');
    } finally {
      setLoading(false);
    }
  }, [semesterFilter]);

  useEffect(() => { void load(); }, [load]);

  const t = data?.totals;

  // 1. SECTION BAR CHART DATA (Real Section Metrics)
  const sectionChartData = useMemo(() => {
    if (!data?.sections) return [];
    return data.sections.map((s) => ({
      name: `${s.semester_number ? `Sem ${s.semester_number} ` : ''}Sec ${s.name}`,
      Students: s.students,
      'TG Verified/Complete': s.tg_complete,
      'Data Pending/Missing': s.tg_missing + s.tg_partial,
      'Subject Clearances': s.verified_rows,
      'Has Dues': s.outstanding,
    }));
  }, [data?.sections]);

  // 2. SUBJECT-WISE ACADEMIC PERFORMANCE DATA (Aggregated across sections)
  const subjectChartData = useMemo(() => {
    if (!data?.subjects) return [];
    const map: Record<string, {
      code: string;
      name: string;
      Students: number;
      Eligible: number;
      'Needs Action': number;
      'Faculty Verified': number;
    }> = {};

    for (const s of data.subjects) {
      if (!map[s.subject_code]) {
        map[s.subject_code] = {
          code: s.subject_code,
          name: s.subject_name,
          Students: 0,
          Eligible: 0,
          'Needs Action': 0,
          'Faculty Verified': 0,
        };
      }
      map[s.subject_code].Students += s.students;
      map[s.subject_code].Eligible += s.eligible;
      map[s.subject_code]['Needs Action'] += s.not_eligible;
      map[s.subject_code]['Faculty Verified'] += s.verified_rows;
    }

    return Object.values(map);
  }, [data?.subjects]);

  // 3. DEPARTMENT CLEARANCE PIPELINE (Donut Chart — mutually exclusive per-student counts)
  const clearancePipelineData = useMemo(() => {
    if (!data?.totals) return [];
    const totals = data.totals;
    const totalStudents = totals.students || 0;
    if (totalStudents === 0) {
      return [{ name: 'No Students', value: 1, color: '#CBD5E1' }];
    }

    const approved = totals.pipeline_approved
      ?? ((totals.hod_stages?.APPROVED ?? 0) + (totals.hod_stages?.FORM_FORWARDED ?? 0) + (totals.hod_stages?.CERTIFICATE_ISSUED ?? 0));
    const forwardedToHod = totals.pipeline_forwarded_to_hod
      ?? Math.max(0, (totals.tg_stages?.FORWARDED ?? 0) - approved);
    const inTgReview = totals.pipeline_in_tg_review
      ?? ((totals.tg_stages?.VERIFIED ?? 0) + (totals.tg_stages?.PENDING_VERIFICATION ?? 0));
    const returnedOrBlocked = totals.pipeline_returned_or_blocked
      ?? ((totals.hod_stages?.REJECTED ?? 0) + (totals.tg_stages?.RETURNED_FOR_CORRECTION ?? 0) + (totals.tg_stages?.BLOCKED ?? 0));
    const awaitingAction = totals.pipeline_awaiting
      ?? Math.max(0, totalStudents - approved - forwardedToHod - inTgReview - returnedOrBlocked);

    const list = [
      { name: 'HOD Approved', value: approved, color: '#10B981' },
      { name: 'Forwarded to HOD', value: forwardedToHod, color: '#3B82F6' },
      { name: 'In TG Review', value: inTgReview, color: '#6366F1' },
      { name: 'Returned / Blocked', value: returnedOrBlocked, color: '#F43F5E' },
      { name: 'Awaiting Clearances', value: awaitingAction, color: '#94A3B8' },
    ].filter((item) => item.value > 0);

    if (list.length === 0) {
      return [{ name: 'Awaiting Clearances', value: totalStudents, color: '#94A3B8' }];
    }
    return list;
  }, [data?.totals]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* -------------------- HEADER & ACTIONS -------------------- */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-5 rounded-2xl shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-blue-500/20 text-blue-400 rounded-lg border border-blue-400/30">
              <ShieldCheck size={20} />
            </span>
            <h1 className="text-xl font-bold tracking-tight">Department Executive Dashboard</h1>
          </div>
          <p className="text-xs text-slate-300 mt-1 flex items-center gap-2">
            <span>Academic Session: <strong>{data?.session.name ?? '2026-27'}</strong></span>
            <span>•</span>
            <span>Department: <strong>CSE - Artificial Intelligence & Data Science</strong></span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-white/10 border border-white/15 rounded-lg p-0.5 text-xs">
            {[
              { val: '', label: 'All Semesters' },
              ...(data?.available_semesters ?? [{ semester_number: 5, name: 'Sem 5', students: 144 }, { semester_number: 7, name: 'Sem 7', students: 56 }]).map((sm) => ({
                val: String(sm.semester_number),
                label: `Sem ${sm.semester_number} (${sm.students})`,
              })),
            ].map((opt) => (
              <button
                key={opt.val || 'all'}
                onClick={() => setSemesterFilter(opt.val)}
                className={`px-2.5 py-1.5 rounded-md font-semibold transition-colors ${
                  semesterFilter === opt.val
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <Link
            to={semesterFilter ? `/hod/students?semester=${semesterFilter}` : '/hod/students'}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 transition-colors rounded-lg px-3.5 py-2 shadow-sm"
          >
            <Users size={15} /> Student Directory & Review
          </Link>
          <Link
            to="/hod/excel"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200 hover:text-white bg-white/10 hover:bg-white/15 border border-white/15 rounded-lg px-3.5 py-2 transition-colors"
          >
            <FileSpreadsheet size={15} /> Excel Sync
          </Link>
          <button
            onClick={() => void load(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300 hover:text-white bg-white/10 hover:bg-white/15 border border-white/15 rounded-lg px-3 py-2 transition-colors"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs shadow-2xs">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span>{error}</span>
          <button className="ml-auto text-rose-500 font-semibold" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}

      {loading && !data ? (
        <div className="flex flex-col items-center justify-center py-20 text-slate-500 gap-3">
          <Loader2 size={28} className="animate-spin text-blue-600" />
          <p className="text-sm font-medium">Gathering live department metrics & academic records…</p>
        </div>
      ) : !data ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center shadow-2xs">
          <ShieldAlert size={36} className="mx-auto text-slate-300" />
          <h3 className="text-base font-bold text-slate-800 mt-3">No Department Data Available</h3>
          <p className="text-xs text-slate-500 mt-1">Please ensure students and academic sessions are populated.</p>
        </div>
      ) : (
        <>
          {/* -------------------- ROW 1: PRIMARY KPI STAT CARDS -------------------- */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            <StatCard
              title="Active Students"
              value={t?.students ?? 0}
              subValue={
                data.sections.length > 0
                  ? `${data.sections.length} Section${data.sections.length === 1 ? '' : 's'} (${data.sections.map((sec) => `${sec.semester_number && !semesterFilter ? `Sem ${sec.semester_number} ` : ''}${sec.name}: ${sec.students}`).join(' · ')})`
                  : `${t?.sections ?? 0} Sections`
              }
              subValueColor="blue"
              icon={<Users size={20} />}
              iconBg="bg-blue-50"
              iconColor="text-blue-600"
            />
            <StatCard
              title="Active Faculty & TGs"
              value={t?.faculty ?? 0}
              subValue={`${t?.subjects ?? 0} Core Subjects assigned`}
              subValueColor="slate"
              icon={<BookOpen size={20} />}
              iconBg="bg-indigo-50"
              iconColor="text-indigo-600"
            />
            <StatCard
              title="TG Verification Readiness"
              value={t?.tg_complete ?? 0}
              subValue={`${t?.tg_partial ?? 0} partial · ${t?.tg_missing ?? 0} awaiting entries`}
              subValueColor={(t?.tg_missing ?? 0) > 0 ? 'amber' : 'green'}
              icon={<CheckCircle2 size={20} />}
              iconBg="bg-emerald-50"
              iconColor="text-emerald-600"
            />
            <StatCard
              title="Total Outstanding Dues"
              value={`₹ ${inr(t?.total_dues ?? 0)}`}
              subValue={t?.outstanding === 0 ? 'Clean Record (₹0 Dues)' : `${t?.outstanding ?? 0} student(s) with dues`}
              subValueColor={(t?.outstanding ?? 0) > 0 ? 'red' : 'green'}
              icon={<Wallet size={20} />}
              iconBg="bg-rose-50"
              iconColor="text-rose-600"
            />
          </div>

          {/* -------------------- ROW 2: SECONDARY KPI METRICS -------------------- */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <MiniStat
              label="Fees Cleared"
              value={`${t?.fees_cleared ?? 0} / ${t?.students ?? 0}`}
              tone={t?.fees_cleared === t?.students ? 'text-emerald-700' : 'text-slate-800'}
              sub={t?.fees_cleared === t?.students ? '100% Cleared' : `${(t?.students ?? 0) - (t?.fees_cleared ?? 0)} Pending`}
            />
            <MiniStat
              label="Avg ERP Attendance"
              value={pctText(t?.avg_erp_pct)}
              tone={(t?.avg_erp_pct ?? 0) >= (data?.min_attendance_pct ?? 75) ? 'text-emerald-700' : 'text-slate-800'}
              sub={`Campus Minimum: ${data?.min_attendance_pct ?? 75}% & above`}
            />
            <MiniStat
              label="Eligible Results"
              value={t?.eligible ?? 0}
              tone="text-emerald-700"
              sub="Criteria Met"
            />
            <MiniStat
              label="Action Required"
              value={t?.not_eligible ?? 0}
              tone="text-rose-700"
              sub="Deficiencies Found"
            />
            <MiniStat
              label="Data Pending"
              value={t?.data_pending ?? 0}
              tone="text-amber-700"
              sub="Subject entries"
            />
            <MiniStat
              label="Stale Clearances"
              value={t?.stale_clearances ?? 0}
              tone={(t?.stale_clearances ?? 0) > 0 ? 'text-rose-700' : 'text-slate-700'}
              sub="Needs sync refresh"
            />
          </div>

          {/* -------------------- ROW 3: INTERACTIVE CHARTS & VISUAL ANALYTICS -------------------- */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* CHART A: Interactive Bar Comparison (Section vs Subject) */}
            <div className="lg:col-span-2 bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <BarChart3 size={17} className="text-blue-600" />
                    {chartViewMode === 'SECTIONS' ? 'Section-Wise Clearance & Verification' : 'Subject-Wise Academic Performance'}
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Live distribution mapped 1:1 with central SIS database records
                  </p>
                </div>

                {/* View Switcher Toggle */}
                <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs font-semibold">
                  <button
                    onClick={() => setChartViewMode('SECTIONS')}
                    className={`px-3 py-1 rounded-md transition-all ${
                      chartViewMode === 'SECTIONS' ? 'bg-white text-blue-700 shadow-2xs font-bold' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {data.sections.length === 1
                      ? `By Section (${data.sections[0].name})`
                      : data.sections.length === 2
                      ? `By Sections (${data.sections[0].name} vs ${data.sections[1].name})`
                      : `By Sections (${data.sections.length})`}
                  </button>
                  <button
                    onClick={() => setChartViewMode('SUBJECTS')}
                    className={`px-3 py-1 rounded-md transition-all ${
                      chartViewMode === 'SUBJECTS' ? 'bg-white text-blue-700 shadow-2xs font-bold' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    By Subjects ({subjectChartData.length})
                  </button>
                </div>
              </div>

              {/* Chart Render Area */}
              <div className="h-72 w-full pt-1">
                <ResponsiveContainer width="100%" height="100%">
                  {chartViewMode === 'SECTIONS' ? (
                    <BarChart data={sectionChartData} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} axisLine={{ stroke: '#CBD5E1' }} tickLine={false} />
                      <YAxis tick={{ fontSize: 10, fill: '#64748B' }} axisLine={false} tickLine={false} />
                      <Tooltip content={<CustomChartTooltip />} />
                      <Legend
                        wrapperStyle={{ fontSize: 11, paddingTop: 10 }}
                        iconType="circle"
                        iconSize={8}
                      />
                      <Bar dataKey="Students" fill="#3B82F6" radius={[4, 4, 0, 0]} maxBarSize={38} />
                      <Bar dataKey="TG Verified/Complete" fill="#10B981" radius={[4, 4, 0, 0]} maxBarSize={38} />
                      <Bar dataKey="Data Pending/Missing" fill="#F59E0B" radius={[4, 4, 0, 0]} maxBarSize={38} />
                      <Bar dataKey="Subject Clearances" fill="#6366F1" radius={[4, 4, 0, 0]} maxBarSize={38} />
                    </BarChart>
                  ) : (
                    <BarChart data={subjectChartData} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                      <XAxis dataKey="code" tick={{ fontSize: 11, fill: '#475569', fontWeight: 600 }} axisLine={{ stroke: '#CBD5E1' }} tickLine={false} />
                      <YAxis tick={{ fontSize: 10, fill: '#64748B' }} axisLine={false} tickLine={false} />
                      <Tooltip content={<CustomChartTooltip />} />
                      <Legend
                        wrapperStyle={{ fontSize: 11, paddingTop: 10 }}
                        iconType="circle"
                        iconSize={8}
                      />
                      <Bar dataKey="Students" fill="#94A3B8" radius={[4, 4, 0, 0]} maxBarSize={28} />
                      <Bar dataKey="Eligible" fill="#10B981" radius={[4, 4, 0, 0]} maxBarSize={28} />
                      <Bar dataKey="Needs Action" fill="#F43F5E" radius={[4, 4, 0, 0]} maxBarSize={28} />
                      <Bar dataKey="Faculty Verified" fill="#2563EB" radius={[4, 4, 0, 0]} maxBarSize={28} />
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>

              {/* Sub-note */}
              <div className="flex items-center justify-between text-[11px] text-slate-500 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200/70">
                <span className="flex items-center gap-1.5 font-medium">
                  <Sparkles size={13} className="text-amber-500" />
                  Insight: Subject eligibility (MST &amp; Assignments) + TG Final Attendance determine readiness.
                </span>
                <Link to={`/hod/students${semesterFilter ? `?semester=${encodeURIComponent(semesterFilter)}` : ''}`} className="text-blue-600 hover:text-blue-800 font-bold inline-flex items-center gap-1">
                  View Full Roster <ArrowRight size={12} />
                </Link>
              </div>
            </div>

            {/* CHART B: Clearance Pipeline Funnel (Donut Chart) */}
            <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs flex flex-col justify-between">
              <div>
                <div className="border-b border-slate-100 pb-3">
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <PieChartIcon size={17} className="text-indigo-600" />
                    Department Clearance Funnel
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    HOD approval stage breakdown ({t?.students ?? 0} students)
                  </p>
                </div>

                <div className="h-56 w-full relative flex items-center justify-center mt-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={clearancePipelineData}
                        cx="50%"
                        cy="50%"
                        innerRadius={58}
                        outerRadius={84}
                        paddingAngle={3}
                        dataKey="value"
                      >
                        {clearancePipelineData.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip content={<CustomChartTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>

                  {/* Centered Total Overlay */}
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-xl font-extrabold text-slate-900 leading-tight">
                      {t?.students ?? 0}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                      Students
                    </span>
                  </div>
                </div>

                {/* Legend List */}
                <div className="space-y-1.5 pt-1">
                  {clearancePipelineData.map((item) => (
                    <div key={item.name} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                        <span className="text-slate-600 font-medium">{item.name}</span>
                      </div>
                      <span className="font-bold text-slate-900">{item.value}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100">
                <Link
                  to={`/hod/students${semesterFilter ? `?semester=${encodeURIComponent(semesterFilter)}` : ''}`}
                  className="w-full inline-flex items-center justify-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-xl py-2.5 transition-colors border border-indigo-200/70"
                >
                  <Award size={14} /> Review & Approve Clearance Forms
                </Link>
              </div>
            </div>
          </div>

          {/* -------------------- ROW 4: SECTION-WISE SUMMARY TABLE -------------------- */}
          <section className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-2xs">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Layers size={16} className="text-blue-600" />
                  Section Performance & Status Summary
                </h2>
                <span className="text-[11px] text-slate-500">
                  Section-level TG readiness, attendance averages, and financial dues audit
                </span>
              </div>
              <span className="text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg px-2.5 py-1">
                {data.sections.length} Sections Active
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 font-semibold">
                  <tr>
                    <th className="text-left font-bold px-5 py-3 text-slate-700">Section</th>
                    <th className="text-right px-3 py-3">Total Students</th>
                    <th className="text-right px-3 py-3">TG Complete</th>
                    <th className="text-right px-3 py-3">TG Partial</th>
                    <th className="text-right px-3 py-3">TG Missing</th>
                    <th className="text-right px-3 py-3">Students with Dues</th>
                    <th className="text-right px-3 py-3">Total Dues</th>
                    <th className="text-right px-3 py-3">Avg ERP Att.</th>
                    <th className="text-right px-3 py-3">Faculty Verified</th>
                    <th className="text-right px-3 py-3">TG Forwarded</th>
                    <th className="text-right px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.sections.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3 font-bold text-slate-900">
                        <span className="inline-flex items-center gap-2">
                          <span className="w-6 h-6 rounded-md bg-blue-100 text-blue-800 font-bold flex items-center justify-center text-xs">
                            {s.name}
                          </span>
                          Section {s.name}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-semibold text-slate-800">{s.students}</td>
                      <td className="px-3 py-3 text-right text-emerald-700 font-bold">{s.tg_complete}</td>
                      <td className="px-3 py-3 text-right text-amber-700 font-medium">{s.tg_partial}</td>
                      <td className="px-3 py-3 text-right text-rose-700 font-medium">{s.tg_missing}</td>
                      <td className="px-3 py-3 text-right">
                        {s.outstanding > 0 ? (
                          <span className="bg-rose-50 text-rose-700 border border-rose-200 px-2 py-0.5 rounded-full font-bold text-[10px]">
                            {s.outstanding} student(s)
                          </span>
                        ) : (
                          <span className="text-emerald-700 font-medium text-[11px]">0 (Clear)</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-slate-800">₹ {inr(s.total_dues)}</td>
                      <td className="px-3 py-3 text-right font-semibold text-slate-700">{pctText(s.avg_erp_pct)}</td>
                      <td className="px-3 py-3 text-right text-emerald-700 font-semibold">{s.verified_rows}</td>
                      <td className="px-3 py-3 text-right text-blue-700 font-semibold">{s.forwarded_rows}</td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          to={`/hod/students${s.semester_number ? `?semester=${s.semester_number}` : ''}`}
                          className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 hover:text-blue-800"
                        >
                          Inspect <ArrowRight size={12} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* -------------------- ROW 5: COLLAPSIBLE SUBJECTS × SECTIONS MATRIX -------------------- */}
          <section className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-2xs">
            <button
              onClick={() => setShowSubjectMatrix(!showSubjectMatrix)}
              className="w-full px-5 py-3.5 border-b border-slate-200 flex items-center justify-between text-left bg-slate-50/70 hover:bg-slate-100/70 transition-colors"
            >
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <GraduationCap size={16} className="text-blue-600" />
                  Subject × Section Evaluation Matrix
                </h2>
                <span className="text-[11px] text-slate-500">
                  {data.subjects.length} subject-section pairings · {t?.evaluated ?? 0} evaluated student-subject records
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs font-bold text-blue-600">
                <span>{showSubjectMatrix ? 'Collapse Detailed Table' : 'Expand Detailed Table'}</span>
                {showSubjectMatrix ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </div>
            </button>

            {showSubjectMatrix && (
              <div className="overflow-x-auto border-t border-slate-100">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="text-left font-bold px-5 py-2.5">Subject</th>
                      <th className="text-left px-3 py-2.5">Section</th>
                      <th className="text-right px-3 py-2.5">Faculty</th>
                      <th className="text-right px-3 py-2.5">Students</th>
                      <th className="text-right px-3 py-2.5">Eligible</th>
                      <th className="text-right px-3 py-2.5">Needs Action</th>
                      <th className="text-right px-3 py-2.5">Data Pending</th>
                      <th className="text-right px-3 py-2.5">Verified</th>
                      <th className="text-right px-3 py-2.5">Forwarded</th>
                      <th className="text-right px-4 py-2.5">Stale</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.subjects.map((s) => (
                      <tr key={`${s.subject_id}-${s.section_id}`} className="hover:bg-slate-50/70">
                        <td className="px-5 py-2.5">
                          <div className="font-bold text-slate-800">{s.subject_code}</div>
                          <div className="text-[11px] text-slate-500 max-w-[240px] truncate">{s.subject_name}</div>
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-slate-700">Section {s.section_name}</td>
                        <td className="px-3 py-2.5 text-right text-slate-700">{s.faculty_count}</td>
                        <td className="px-3 py-2.5 text-right font-semibold text-slate-800">{s.students}</td>
                        <td className="px-3 py-2.5 text-right text-emerald-700 font-bold">{s.eligible}</td>
                        <td className="px-3 py-2.5 text-right text-rose-700 font-semibold">{s.not_eligible}</td>
                        <td className="px-3 py-2.5 text-right text-amber-700">{s.data_pending}</td>
                        <td className="px-3 py-2.5 text-right text-emerald-700 font-semibold">{s.verified_rows}</td>
                        <td className="px-3 py-2.5 text-right text-blue-700 font-semibold">{s.forwarded_rows}</td>
                        <td className={`px-4 py-2.5 text-right font-semibold ${s.stale_rows > 0 ? 'text-rose-700' : 'text-slate-400'}`}>
                          {s.stale_rows}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* -------------------- ROW 6: FACULTY & TG DIRECTORY -------------------- */}
          <section className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-2xs">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <UserCheck size={16} className="text-indigo-600" />
                  Assigned Faculty & Teacher Guardians
                </h2>
                <span className="text-[11px] text-slate-500">
                  Subject assignments, active evaluation progress, and assigned student cohorts
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsRegisterOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold shadow-2xs transition-colors"
              >
                <UserPlus size={14} /> Register New Faculty / TG
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="text-left font-bold px-5 py-3">Employee</th>
                    <th className="text-left px-3 py-3">Name</th>
                    <th className="text-left px-3 py-3">Designation</th>
                    <th className="text-right px-3 py-3">Subjects</th>
                    <th className="text-right px-3 py-3">Sections</th>
                    <th className="text-right px-3 py-3">Students</th>
                    <th className="text-right px-3 py-3">Eligible</th>
                    <th className="text-right px-3 py-3">Needs Action</th>
                    <th className="text-right px-3 py-3">Verified</th>
                    <th className="text-right px-3 py-3">Forwarded</th>
                    <th className="text-left px-4 py-3">TG Scope</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.faculty.map((f) => (
                    <tr key={f.faculty_id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3 font-bold text-slate-900 whitespace-nowrap">{f.employee_id}</td>
                      <td className="px-3 py-3 font-semibold text-slate-800">{f.full_name}</td>
                      <td className="px-3 py-3 text-slate-500">{f.designation}</td>
                      <td className="px-3 py-3 text-right font-medium text-slate-700">{f.subjects}</td>
                      <td className="px-3 py-3 text-right font-medium text-slate-700">{f.sections}</td>
                      <td className="px-3 py-3 text-right font-bold text-slate-900">{f.students}</td>
                      <td className="px-3 py-3 text-right text-emerald-700 font-bold">{f.eligible}</td>
                      <td className="px-3 py-3 text-right text-rose-700 font-medium">{f.not_eligible}</td>
                      <td className="px-3 py-3 text-right text-emerald-700 font-semibold">{f.verified_rows}</td>
                      <td className="px-3 py-3 text-right text-blue-700 font-semibold">{f.forwarded_rows}</td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                        {f.tg_students > 0 ? (
                          <span className="inline-flex items-center gap-1.5 bg-indigo-50 text-indigo-700 border border-indigo-200/70 px-2 py-0.5 rounded-md font-semibold text-[10px]">
                            TG: {f.tg_students} students
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Modal */}
          <RegisterFacultyModal
            isOpen={isRegisterOpen}
            onClose={() => setIsRegisterOpen(false)}
            onSuccess={() => void load()}
          />
        </>
      )}
    </div>
  );
};

export default HodOverview;
