import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, BookOpen, CheckCircle2, Clock, FileSpreadsheet,
  GraduationCap, Loader2, RefreshCw, Users,
} from 'lucide-react';
import { api } from '../../api/client';

/* Faculty overview — every number is an API aggregate over the central DB. */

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
}

interface OverviewResponse {
  assignments: AssignmentAgg[];
  totals: {
    assignments: number;
    subjects: number;
    student_records: number;
    eligible: number;
    not_eligible: number;
    data_pending: number;
    not_evaluated: number;
    stale: number;
  };
}

const Stat: React.FC<{
  label: string;
  value: React.ReactNode;
  icon: React.ElementType;
  tone?: string;
}> = ({ label, value, icon: Icon, tone }) => (
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3.5 flex items-center gap-3">
    <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${tone ?? 'bg-slate-100 text-slate-600'}`}>
      <Icon size={17} />
    </div>
    <div>
      <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
      <div className="text-xl font-semibold text-slate-900 leading-tight">{value}</div>
    </div>
  </div>
);

function pct(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

export const FacultyOverview: React.FC = () => {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.get<OverviewResponse>('/api/faculty/overview'));
    } catch (err: any) {
      setError(err?.message || 'Could not load the faculty overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const totals = data?.totals;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Faculty Workspace</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Real eligibility aggregates across your assigned subjects · source: central database
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/faculty/excel"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3.5 py-2"
          >
            <FileSpreadsheet size={15} /> Excel Sync
          </Link>
          <button
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-lg px-3 py-2"
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-4 py-3 text-xs">
          <AlertTriangle size={15} className="mt-0.5" /> {error}
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-10 justify-center">
          <Loader2 size={16} className="animate-spin" /> Loading faculty aggregates…
        </div>
      ) : !data || data.assignments.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-10 text-center">
          <BookOpen size={24} className="mx-auto text-slate-300" />
          <p className="text-sm text-slate-600 mt-2">No active subject assignment is linked to your account.</p>
          <p className="text-xs text-slate-400 mt-1">Ask the HOD to assign subjects/sections to your faculty profile.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Stat label="Subjects" value={totals?.subjects ?? 0} icon={BookOpen} tone="bg-blue-50 text-blue-600" />
            <Stat label="Student × subject" value={totals?.student_records ?? 0} icon={Users} tone="bg-slate-100 text-slate-600" />
            <Stat label="Eligible" value={totals?.eligible ?? 0} icon={CheckCircle2} tone="bg-emerald-50 text-emerald-600" />
            <Stat label="Not eligible" value={totals?.not_eligible ?? 0} icon={AlertTriangle} tone="bg-rose-50 text-rose-600" />
            <Stat label="Not evaluated" value={totals?.not_evaluated ?? 0} icon={Clock} tone="bg-amber-50 text-amber-600" />
          </div>

          {totals && totals.stale > 0 && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-4 py-3 text-xs flex items-start gap-2">
              <AlertTriangle size={15} className="mt-0.5" />
              {totals.stale} previously verified clearance record(s) changed after verification and are marked stale.
            </div>
          )}

          <div>
            <h2 className="text-sm font-semibold text-slate-900 mb-2.5">My subjects</h2>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {data.assignments.map((a) => {
                const evaluated = a.eligible_count + a.not_eligible_count + a.data_pending_count;
                return (
                  <div key={a.assignment_id} className="bg-white border border-slate-200 rounded-xl p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-slate-900">{a.subject_code}</span>
                          <span className="text-[10px] uppercase tracking-wider bg-slate-100 text-slate-600 rounded-full px-2 py-0.5">
                            Section {a.section_name}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5 truncate">{a.subject_name}</div>
                        <div className="text-[10px] text-slate-400 mt-1">
                          {a.semester_name} · {a.session_name} · {a.student_count} students · {a.credits} credits
                        </div>
                      </div>
                      <GraduationCap size={18} className="text-slate-300 shrink-0" />
                    </div>

                    <div className="mt-3">
                      <div className="flex items-center justify-between text-[10px] text-slate-500 mb-1">
                        <span>{evaluated} of {a.student_count} evaluated</span>
                        <span>{a.eligible_count} eligible</span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden flex">
                        <div className="bg-emerald-500 h-full" style={{ width: `${pct(a.eligible_count, a.student_count)}%` }} />
                        <div className="bg-rose-400 h-full" style={{ width: `${pct(a.not_eligible_count, a.student_count)}%` }} />
                        <div className="bg-amber-300 h-full" style={{ width: `${pct(a.data_pending_count, a.student_count)}%` }} />
                      </div>
                      <div className="grid grid-cols-4 gap-1 mt-2 text-center">
                        <div>
                          <div className="text-sm font-semibold text-emerald-700">{a.eligible_count}</div>
                          <div className="text-[9px] uppercase tracking-wide text-slate-400">Eligible</div>
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-rose-700">{a.not_eligible_count}</div>
                          <div className="text-[9px] uppercase tracking-wide text-slate-400">Not eligible</div>
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-amber-700">{a.data_pending_count}</div>
                          <div className="text-[9px] uppercase tracking-wide text-slate-400">Data pending</div>
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-slate-600">{a.not_evaluated_count}</div>
                          <div className="text-[9px] uppercase tracking-wide text-slate-400">Not evaluated</div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between">
                      <div className="text-[10px] text-slate-400">
                        Policy: min {Number(a.min_attendance_pct ?? 75)}% attendance · MST ≥ {Number(a.min_mst_marks ?? 15)}
                        {a.required_assignments ? ` · ${a.required_assignments} assignments` : ''}
                      </div>
                      <Link
                        to={`/faculty/subjects/${a.subject_id}/${a.section_id}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800"
                      >
                        Open roster <ArrowRight size={13} />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default FacultyOverview;
