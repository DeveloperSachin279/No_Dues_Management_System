import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, Award, BookOpen, CheckCircle2, Clock,
  ExternalLink, FileSpreadsheet, GraduationCap, Loader2, RefreshCw,
  Sparkles, TrendingUp, Users, Zap,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

/* Faculty overview — live Google Sheet synchronized aggregates over PostgreSQL */

interface AssignmentAgg {
  assignment_id: string;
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
  student_count: number;
  eligible_count: number;
  not_eligible_count: number;
  data_pending_count: number;
  evaluated_count: number;
  not_evaluated_count: number;
  stale_count: number;
  verified_count: number;
  avg_scaled_mst: number;
  max_scaled_mst: number;
  avg_att_pct: number;
  mst_pass_count: number;
}

interface TopPerformer {
  enrollment_number: string;
  full_name: string;
  subject_code: string;
  section_name: string;
  mst_best_marks: number;
  sheet_data: {
    mst_1?: { total_28: number; co1: number; co2: number };
    mst_scaled_20?: number;
    mst_total_70?: number;
  };
}

interface AttentionStudent {
  enrollment_number: string;
  full_name: string;
  subject_code: string;
  section_name: string;
  mst_best_marks: number | null;
  sheet_data: {
    mst_1?: { total_28: number; present?: string; co1: number; co2: number };
    mst_scaled_20?: number;
  };
}

interface OverviewResponse {
  assignments: AssignmentAgg[];
  top_performers?: TopPerformer[];
  attention_students?: AttentionStudent[];
  last_sync_time?: string | null;
  totals: {
    assignments: number;
    subjects: number;
    student_records: number;
    eligible: number;
    not_eligible: number;
    data_pending: number;
    not_evaluated: number;
    stale: number;
    mst_passed?: number;
  };
}

const StatTile: React.FC<{
  label: string;
  value: React.ReactNode;
  subtitle?: string;
  icon: React.ElementType;
  tone?: string;
}> = ({ label, value, subtitle, icon: Icon, tone }) => (
  <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-sm hover:shadow transition-shadow">
    <div className="flex items-center justify-between">
      <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">{label}</div>
      <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${tone ?? 'bg-slate-100 text-slate-600'}`}>
        <Icon size={16} />
      </div>
    </div>
    <div className="text-2xl font-bold text-slate-900 mt-2 leading-none">{value}</div>
    {subtitle && <div className="text-[11px] text-slate-500 mt-1">{subtitle}</div>}
  </div>
);

function pct(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

const GOOGLE_SHEET_EDIT_URL =
  'https://docs.google.com/spreadsheets/d/1caRN5XFDOUKmhOmimzwxs2Ig62Q9mMlBTKporKit0Ys/edit?gid=1267330574#gid=1267330574';

export const FacultyOverview: React.FC = () => {
  const { user } = useAuth();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const suffix = forceRefresh ? '?refresh=1' : '';
      const res = await api.get<OverviewResponse>(`/api/faculty/overview${suffix}`);
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Could not load the faculty overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSyncGoogleSheet = async () => {
    setSyncing(true);
    setSyncMessage(null);
    setError(null);
    try {
      const hasSem7 = assignments.some((a) => /7/i.test(a.semester_name || '') || /^AD7/i.test(a.subject_code));
      const outcome: any = await api.post('/api/excel/google-sync', hasSem7 ? { semester: 7 } : { url: GOOGLE_SHEET_EDIT_URL });
      setSyncMessage(
        `✓ Google Sheet (Sem ${outcome.semesterNumber ?? (hasSem7 ? 7 : 5)}) synced successfully! Updated ${outcome.studentsUpdated ?? 0} students across ${outcome.sheetsProcessed ?? 0} subject sheets.`
      );
      await load();
    } catch (err: any) {
      setError(err?.message || 'Google Sheets sync failed. Please check network connection.');
    } finally {
      setSyncing(false);
    }
  };

  const totals = data?.totals;
  const assignments = data?.assignments ?? [];
  const topPerformers = data?.top_performers ?? [];
  const attentionStudents = data?.attention_students ?? [];

  // Calculate weighted MST stats across all sections
  const totalStudents = totals?.student_records ?? 0;
  const overallMstPassed = totals?.mst_passed ?? assignments.reduce((acc, a) => acc + (a.mst_pass_count ?? 0), 0);
  const passRate = totalStudents > 0 ? Math.round((overallMstPassed / totalStudents) * 100) : 0;
  const avgClassMst =
    assignments.length > 0
      ? (
          assignments.reduce((acc, a) => acc + Number(a.avg_scaled_mst || 0), 0) / assignments.length
        ).toFixed(1)
      : '0.0';

  return (
    <div className="space-y-6">
      {/* Hero Header & Live Google Sheet Bar */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-blue-950 rounded-2xl p-5 sm:p-6 text-white shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-blue-500/30 text-blue-200 border border-blue-400/30">
                Department of CSE (AI & Data Science)
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Live Sync Active
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
              {user?.fullName ? `${user.fullName} · Faculty Workspace` : 'Faculty & Subject Workspace'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl">
              Real-time Google Sheet synchronization · Theory, Lab & Project Marks · {assignments[0]?.semester_name ?? 'Active Semester'} (Session 2026-27)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => void handleSyncGoogleSheet()}
              disabled={syncing}
              className="inline-flex items-center gap-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 active:bg-blue-700 px-4 py-2.5 rounded-xl shadow transition-all disabled:opacity-60"
            >
              {syncing ? <Loader2 size={15} className="animate-spin" /> : <Zap size={15} className="text-amber-300" />}
              {syncing ? 'Syncing Live Sheet…' : 'Sync Live Sheet ⚡'}
            </button>
            <a
              href={assignments.some((a) => /7/i.test(a.semester_name || '') || /^AD7/i.test(a.subject_code))
                ? 'https://docs.google.com/spreadsheets/d/1hmxyvHtqzxV8yT4nKv72Jdr0YkMpy_2LBHUaM7p3OFU/edit?gid=1267330574#gid=1267330574'
                : GOOGLE_SHEET_EDIT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-200 hover:text-white bg-white/10 hover:bg-white/20 border border-white/15 px-3.5 py-2.5 rounded-xl transition-colors"
            >
              <ExternalLink size={14} /> Open Google Sheet
            </a>
            <button
              onClick={() => void load(true)}
              disabled={loading}
              className="p-2.5 text-slate-300 hover:text-white bg-white/10 hover:bg-white/20 rounded-xl transition-colors"
              title="Check Google Sheet & reload"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Live sync details footer in hero */}
        <div className="mt-4 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between text-xs text-slate-300 gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet size={14} className="text-emerald-400" />
            <span>
              Master Workbook:{' '}
              <code className="text-blue-200 bg-white/10 px-1.5 py-0.5 rounded text-[11px]">
                {assignments.some((a) => /7/i.test(a.semester_name || '') || /^AD7/i.test(a.subject_code))
                  ? '7 sem_july_dec 2026.xlsx'
                  : 'project 5 sem_july_dec 2026.xlsx'}
              </code>
            </span>
          </div>
          <div className="text-[11px] text-slate-400">
            {data?.last_sync_time
              ? `Last synced: ${new Date(data.last_sync_time).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`
              : 'Auto-sync active on every Google Sheet edit'}
          </div>
        </div>
      </div>

      {syncMessage && (
        <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-xs shadow-sm">
          <CheckCircle2 size={16} className="mt-0.5 text-emerald-600 shrink-0" />
          <div className="flex-1">{syncMessage}</div>
          <button className="text-emerald-600 hover:text-emerald-800 text-xs font-medium" onClick={() => setSyncMessage(null)}>
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs shadow-sm">
          <AlertTriangle size={16} className="mt-0.5 text-rose-600 shrink-0" />
          <div className="flex-1">{error}</div>
          <button className="text-rose-600 hover:text-rose-800 text-xs font-medium" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="flex flex-col items-center justify-center gap-3 py-16 bg-white border border-slate-200 rounded-2xl">
          <Loader2 size={24} className="animate-spin text-blue-600" />
          <p className="text-xs text-slate-500 font-medium">Loading live faculty analytics…</p>
        </div>
      ) : !data || assignments.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
          <BookOpen size={32} className="mx-auto text-slate-300" />
          <h3 className="text-base font-semibold text-slate-800 mt-3">No Subject Assigned Yet</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            Your account is ready. Ask the HOD to link your profile to semester subjects and sections in the HOD Panel.
          </p>
        </div>
      ) : (
        <>
          {/* 6 Executive KPI Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <StatTile
              label="Assigned Load"
              value={`${totals?.subjects ?? 1} Sub`}
              subtitle={`${totals?.assignments ?? 2} Sections`}
              icon={BookOpen}
              tone="bg-blue-50 text-blue-600"
            />
            <StatTile
              label="Active Students"
              value={totalStudents}
              subtitle="Enrolled across sections"
              icon={Users}
              tone="bg-indigo-50 text-indigo-600"
            />
            <StatTile
              label="MST Class Avg"
              value={`${avgClassMst}/20`}
              subtitle="SISTec scaled scale"
              icon={TrendingUp}
              tone="bg-emerald-50 text-emerald-600"
            />
            <StatTile
              label="MST Pass Rate"
              value={`${passRate}%`}
              subtitle={`${overallMstPassed}/${totalStudents} passing (≥7)`}
              icon={Award}
              tone="bg-amber-50 text-amber-600"
            />
            <StatTile
              label="Attendance Avg"
              value={assignments[0]?.avg_att_pct ? `${assignments[0].avg_att_pct}%` : '0%'}
              subtitle="Register avg (min 75%)"
              icon={Clock}
              tone="bg-purple-50 text-purple-600"
            />
            <StatTile
              label="Form Clearance"
              value={`${totals?.eligible ?? 0}`}
              subtitle={`${totals?.not_eligible ?? totalStudents} awaiting TG dues`}
              icon={CheckCircle2}
              tone="bg-slate-100 text-slate-700"
            />
          </div>

          {/* Assigned Subjects & Sections Section */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 tracking-tight">Assigned Subjects & Sections</h2>
                <p className="text-xs text-slate-500">Live roster performance, MST score distribution & evaluation status</p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {assignments.map((a) => {
                const evaluated = a.eligible_count + a.not_eligible_count + a.data_pending_count;
                const passCount = a.mst_pass_count ?? 0;
                const passPct = a.student_count > 0 ? Math.round((passCount / a.student_count) * 100) : 0;
                const avgMst = a.avg_scaled_mst ?? 0;
                const maxMst = a.max_scaled_mst ?? 0;

                return (
                  <div
                    key={a.assignment_id}
                    className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between"
                  >
                    <div>
                      {/* Subject Header */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-base font-bold text-slate-900">{a.subject_code}</span>
                            <span className="text-[11px] font-semibold uppercase tracking-wider bg-blue-50 text-blue-700 border border-blue-200/60 rounded-full px-2.5 py-0.5">
                              Section {a.section_name}
                            </span>
                            <span className="text-[10px] font-medium bg-slate-100 text-slate-600 rounded-full px-2 py-0.5">
                              {a.credits} Credits
                            </span>
                          </div>
                          <div className="text-xs font-medium text-slate-700 mt-1">{a.subject_name}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {a.semester_name} · {a.session_name} · {a.student_count} registered students
                          </div>
                        </div>
                        <div className="w-10 h-10 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center shrink-0">
                          <GraduationCap size={20} className="text-slate-400" />
                        </div>
                      </div>

                      {/* Live Performance Metric Badges */}
                      <div className="grid grid-cols-3 gap-2 mt-4 pt-4 border-t border-slate-100">
                        <div className="bg-slate-50 rounded-xl p-2.5 text-center">
                          <div className="text-[10px] font-medium uppercase text-slate-400">Class Avg MST</div>
                          <div className="text-base font-bold text-slate-900 mt-0.5">{avgMst}/20</div>
                          <div className="text-[10px] text-slate-500">Scaled mark</div>
                        </div>
                        <div className="bg-slate-50 rounded-xl p-2.5 text-center">
                          <div className="text-[10px] font-medium uppercase text-slate-400">Highest Score</div>
                          <div className="text-base font-bold text-emerald-700 mt-0.5">{maxMst}/20</div>
                          <div className="text-[10px] text-slate-500">Top performer</div>
                        </div>
                        <div className="bg-slate-50 rounded-xl p-2.5 text-center">
                          <div className="text-[10px] font-medium uppercase text-slate-400">MST Pass (≥7)</div>
                          <div className="text-base font-bold text-blue-700 mt-0.5">{passCount}</div>
                          <div className="text-[10px] text-slate-500">{passPct}% of class</div>
                        </div>
                      </div>

                      {/* Visual Pass Rate Progress Bar */}
                      <div className="mt-4">
                        <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1.5 font-medium">
                          <span>MST Pass Rate: {passPct}%</span>
                          <span>{passCount} of {a.student_count} students</span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden flex">
                          <div
                            className="bg-emerald-500 h-full rounded-full transition-all"
                            style={{ width: `${passPct}%` }}
                          />
                        </div>
                      </div>

                      {/* Eligibility Breakdown */}
                      <div className="grid grid-cols-4 gap-1.5 mt-3 text-center bg-slate-50/70 p-2 rounded-xl">
                        <div>
                          <div className="text-xs font-bold text-emerald-700">{a.eligible_count}</div>
                          <div className="text-[9px] uppercase tracking-wide text-slate-400">Eligible</div>
                        </div>
                        <div>
                          <div className="text-xs font-bold text-rose-700">{a.not_eligible_count}</div>
                          <div className="text-[9px] uppercase tracking-wide text-slate-400">In Progress</div>
                        </div>
                        <div>
                          <div className="text-xs font-bold text-amber-700">{a.data_pending_count}</div>
                          <div className="text-[9px] uppercase tracking-wide text-slate-400">Pending</div>
                        </div>
                        <div>
                          <div className="text-xs font-bold text-slate-600">{a.not_evaluated_count}</div>
                          <div className="text-[9px] uppercase tracking-wide text-slate-400">Unevaluated</div>
                        </div>
                      </div>
                    </div>

                    {/* Action Footer */}
                    <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                      <div className="text-[10px] text-slate-500">
                        Criteria: MST ≥ {a.min_mst_marks ?? 7} · Assignments {a.required_assignments ?? 5}
                      </div>
                      <Link
                        to={`/faculty/subjects/${a.subject_id}/${a.section_id}`}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-lg transition-colors"
                      >
                        Open Student Roster <ArrowRight size={13} />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Actionable Insights: Top Performers & Remedial Watchlist */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Top MST Performers Card */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3.5">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                    <Sparkles size={16} />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Top MST Performers</h3>
                    <p className="text-[11px] text-slate-500">Highest scores recorded in live Google Sheet</p>
                  </div>
                </div>
                <span className="text-[10px] font-semibold uppercase tracking-wider bg-amber-100/70 text-amber-800 px-2 py-0.5 rounded-md">
                  Top 5
                </span>
              </div>

              {topPerformers.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">No MST marks evaluated yet.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {topPerformers.map((st, idx) => {
                    const mst1 = st.sheet_data?.mst_1?.total_28 ?? null;
                    const mst2 = (st.sheet_data as any)?.mst_2?.total_42 ?? null;
                    const medals = ['🥇', '🥈', '🥉', '#4', '#5'];

                    return (
                      <div key={st.enrollment_number} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-6 text-center text-sm font-bold text-slate-600 shrink-0">
                            {medals[idx]}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-800 truncate">{st.full_name}</div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {st.enrollment_number} · Sec {st.section_name}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-xs font-bold text-emerald-700">
                            {mst1 !== null ? `MST I: ${mst1}/28` : '—'}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {mst2 !== null ? `MST II: ${mst2}/42` : ''}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Remedial / Attention Watchlist Card */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3.5">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
                    <AlertTriangle size={16} />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Remedial & Attention Watchlist</h3>
                    <p className="text-[11px] text-slate-500">Students scoring &lt; 7/20 in MST or absent</p>
                  </div>
                </div>
                <span className="text-[10px] font-semibold uppercase tracking-wider bg-rose-100/70 text-rose-800 px-2 py-0.5 rounded-md">
                  Action Needed
                </span>
              </div>

              {attentionStudents.length === 0 ? (
                <div className="py-8 text-center text-xs text-emerald-600 font-medium">
                  ✓ All active students meet the passing threshold.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {attentionStudents.map((st) => {
                    const isAbsent = st.sheet_data?.mst_1?.present === 'A' || st.mst_best_marks === 0;
                    const scaledScore = st.sheet_data?.mst_scaled_20 ?? st.mst_best_marks ?? 0;

                    return (
                      <div key={st.enrollment_number} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-800 truncate">{st.full_name}</div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            {st.enrollment_number} · Sec {st.section_name}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              isAbsent
                                ? 'bg-rose-100 text-rose-700 border border-rose-200'
                                : 'bg-amber-100 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {isAbsent ? 'Absent in MST 1' : `Score: ${scaledScore}/20 (Remedial)`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Workflow & Synchronization Guarantee Card */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <CheckCircle2 size={16} className="text-blue-600 shrink-0" />
              <span>
                <strong>Data Synchronization Guarantee:</strong> Google Sheet changes (MST I/II marks &amp; assignments)
                flow directly into student subject records. Once Teacher Guardians complete final attendance and fee clearance,
                students automatically transition to Eligible for HOD form forwarding.
              </span>
            </div>
            <Link
              to="/faculty/excel"
              className="inline-flex items-center gap-1 font-semibold text-blue-600 hover:text-blue-800 shrink-0"
            >
              Excel Sync Logs <ArrowRight size={13} />
            </Link>
          </div>
        </>
      )}
    </div>
  );
};

export default FacultyOverview;
