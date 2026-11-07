import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, BookOpen, CheckCircle2, Clock, FileSpreadsheet,
  GraduationCap, Loader2, RefreshCw, ShieldCheck, Users, Wallet, XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import { StatCard } from '../../components/common/StatCard';

/* HOD department overview — every figure is a live aggregate from /api/hod/overview.
 * No fabricated rows or metrics. Approval decisions ship with the workflow phase. */

interface SectionRow {
  id: string;
  name: string;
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
    tg_stages: Record<string, number>;
    faculty_stages: Record<string, number>;
    hod_stages: Record<string, number>;
  };
  sections: SectionRow[];
  subjects: SubjectRow[];
  faculty: FacultyRow[];
}

const STAGE_LABELS: Record<string, string> = {
  NOT_STARTED: 'Not started',
  PENDING_VERIFICATION: 'Pending verification',
  VERIFIED: 'Verified',
  RETURNED_FOR_CORRECTION: 'Returned for correction',
  FORWARDED: 'Forwarded',
  BLOCKED: 'Blocked',
  DATA_PENDING: 'Data pending',
  DATA_AVAILABLE: 'Data available',
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  FORM_FORWARDED: 'Form forwarded',
  CERTIFICATE_ISSUED: 'Certificate issued',
};

function stageLabel(stage: string): string {
  return STAGE_LABELS[stage] ?? stage.replace(/_/g, ' ').toLowerCase();
}

function inr(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value);
}

function pctText(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${value}%`;
}

const MiniStat: React.FC<{ label: string; value: React.ReactNode; tone?: string }> = ({ label, value, tone }) => (
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
    <div className={`text-lg font-semibold leading-tight mt-0.5 ${tone ?? 'text-slate-900'}`}>{value}</div>
  </div>
);

const StagePanel: React.FC<{ title: string; stages: Record<string, number> }> = ({ title, stages }) => (
  <section className="bg-white border border-slate-200 rounded-xl p-4">
    <h3 className="text-sm font-semibold text-slate-900 mb-2.5">{title}</h3>
    {Object.keys(stages).length === 0 ? (
      <p className="text-xs text-slate-400">No rows yet.</p>
    ) : (
      <ul className="space-y-1.5">
        {Object.entries(stages).sort((a, b) => b[1] - a[1]).map(([stage, n]) => (
          <li key={stage} className="flex items-center justify-between text-xs">
            <span className="text-slate-600">{stageLabel(stage)}</span>
            <span className="font-semibold text-slate-900">{n}</span>
          </li>
        ))}
      </ul>
    )}
  </section>
);

export const HodOverview: React.FC = () => {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.get<OverviewResponse>('/api/hod/overview'));
    } catch (err: any) {
      setError(err?.message || 'Could not load the department overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const t = data?.totals;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck size={20} className="text-blue-600" />
            Department Overview
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            HOD monitoring · {data?.session.name ?? 'active session'} · source: central database
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/hod/students"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3.5 py-2"
          >
            <Users size={15} /> Students
          </Link>
          <Link
            to="/hod/excel"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3.5 py-2"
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
          <button className="ml-auto text-rose-500" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-10 justify-center">
          <Loader2 size={16} className="animate-spin" /> Loading department aggregates…
        </div>
      ) : !data ? (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-10 text-center">
          <ShieldCheck size={24} className="mx-auto text-slate-300" />
          <p className="text-sm text-slate-600 mt-2">No department data available.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <StatCard
              title="Active students"
              value={t?.students ?? 0}
              subValue={`${t?.sections ?? 0} sections`}
              subValueColor="blue"
              icon={<Users size={20} />}
              iconBg="bg-blue-50"
              iconColor="text-blue-600"
            />
            <StatCard
              title="Active faculty"
              value={t?.faculty ?? 0}
              subValue={`${t?.subjects ?? 0} subjects`}
              subValueColor="slate"
              icon={<BookOpen size={20} />}
              iconBg="bg-indigo-50"
              iconColor="text-indigo-600"
            />
            <StatCard
              title="TG data complete"
              value={t?.tg_complete ?? 0}
              subValue={`${t?.tg_partial ?? 0} partial · ${t?.tg_missing ?? 0} missing`}
              subValueColor={(t?.tg_missing ?? 0) > 0 ? 'amber' : 'green'}
              icon={<CheckCircle2 size={20} />}
              iconBg="bg-emerald-50"
              iconColor="text-emerald-600"
            />
            <StatCard
              title="Total outstanding dues"
              value={`₹ ${inr(t?.total_dues ?? 0)}`}
              subValue={`${t?.outstanding ?? 0} student(s)`}
              subValueColor={(t?.outstanding ?? 0) > 0 ? 'red' : 'green'}
              icon={<Wallet size={20} />}
              iconBg="bg-rose-50"
              iconColor="text-rose-600"
            />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
            <MiniStat label="Fees cleared" value={t?.fees_cleared ?? 0} tone="text-emerald-700" />
            <MiniStat label="Avg ERP attendance" value={pctText(t?.avg_erp_pct)} />
            <MiniStat label="Eligible results" value={t?.eligible ?? 0} tone="text-emerald-700" />
            <MiniStat label="Not eligible" value={t?.not_eligible ?? 0} tone="text-rose-700" />
            <MiniStat label="Data pending" value={t?.data_pending ?? 0} tone="text-amber-700" />
            <MiniStat label="Stale clearances" value={t?.stale_clearances ?? 0} tone={(t?.stale_clearances ?? 0) > 0 ? 'text-rose-700' : 'text-slate-900'} />
          </div>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Sections</h2>
              <span className="text-[11px] text-slate-500">TG completeness, dues and subject-clearance state</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Section</th>
                    <th className="text-right font-medium px-3 py-2.5">Students</th>
                    <th className="text-right font-medium px-3 py-2.5">TG entered</th>
                    <th className="text-right font-medium px-3 py-2.5">Complete</th>
                    <th className="text-right font-medium px-3 py-2.5">Partial</th>
                    <th className="text-right font-medium px-3 py-2.5">Missing</th>
                    <th className="text-right font-medium px-3 py-2.5">Outstanding</th>
                    <th className="text-right font-medium px-3 py-2.5">Dues (₹)</th>
                    <th className="text-right font-medium px-3 py-2.5">Avg ERP</th>
                    <th className="text-right font-medium px-3 py-2.5">Verified</th>
                    <th className="text-right font-medium px-3 py-2.5">Forwarded</th>
                    <th className="text-right font-medium px-3 py-2.5">Returned</th>
                    <th className="text-right font-medium px-3 py-2.5">Stale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.sections.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-semibold text-slate-800">{s.name}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{s.students}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{s.tg_entered}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700 font-medium">{s.tg_complete}</td>
                      <td className="px-3 py-2.5 text-right text-amber-700">{s.tg_partial}</td>
                      <td className="px-3 py-2.5 text-right text-rose-700">{s.tg_missing}</td>
                      <td className="px-3 py-2.5 text-right text-rose-700">{s.outstanding}</td>
                      <td className="px-3 py-2.5 text-right font-medium text-slate-800">{inr(s.total_dues)}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{pctText(s.avg_erp_pct)}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700">{s.verified_rows}</td>
                      <td className="px-3 py-2.5 text-right text-blue-700">{s.forwarded_rows}</td>
                      <td className="px-3 py-2.5 text-right text-rose-700">{s.returned_rows}</td>
                      <td className={`px-3 py-2.5 text-right ${s.stale_rows > 0 ? 'text-rose-700 font-semibold' : 'text-slate-400'}`}>
                        {s.stale_rows}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <StagePanel title="TG clearance stages" stages={t?.tg_stages ?? {}} />
            <StagePanel title="Subject clearance stages" stages={t?.faculty_stages ?? {}} />
            <StagePanel title="HOD approval stages" stages={t?.hod_stages ?? {}} />
          </div>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Subjects × sections</h2>
              <span className="text-[11px] text-slate-500">
                {data.subjects.length} subject-section pairs · {t?.evaluated ?? 0} evaluated results
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Subject</th>
                    <th className="text-left font-medium px-3 py-2.5">Section</th>
                    <th className="text-right font-medium px-3 py-2.5">Faculty</th>
                    <th className="text-right font-medium px-3 py-2.5">Students</th>
                    <th className="text-right font-medium px-3 py-2.5">Eligible</th>
                    <th className="text-right font-medium px-3 py-2.5">Not eligible</th>
                    <th className="text-right font-medium px-3 py-2.5">Data pending</th>
                    <th className="text-right font-medium px-3 py-2.5">Not evaluated</th>
                    <th className="text-right font-medium px-3 py-2.5">Verified</th>
                    <th className="text-right font-medium px-3 py-2.5">Forwarded</th>
                    <th className="text-right font-medium px-3 py-2.5">Stale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.subjects.map((s) => (
                    <tr key={`${s.subject_id}-${s.section_id}`} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-800">{s.subject_code}</div>
                        <div className="text-slate-400 max-w-[220px] truncate">{s.subject_name}</div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{s.section_name}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{s.faculty_count}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{s.students}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700 font-medium">{s.eligible}</td>
                      <td className="px-3 py-2.5 text-right text-rose-700">{s.not_eligible}</td>
                      <td className="px-3 py-2.5 text-right text-amber-700">{s.data_pending}</td>
                      <td className="px-3 py-2.5 text-right text-slate-500">{s.not_evaluated}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700">{s.verified_rows}</td>
                      <td className="px-3 py-2.5 text-right text-blue-700">{s.forwarded_rows}</td>
                      <td className={`px-3 py-2.5 text-right ${s.stale_rows > 0 ? 'text-rose-700 font-semibold' : 'text-slate-400'}`}>
                        {s.stale_rows}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Faculty</h2>
              <span className="text-[11px] text-slate-500">Subject load, eligibility outcomes and TG authority</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Employee</th>
                    <th className="text-left font-medium px-3 py-2.5">Name</th>
                    <th className="text-left font-medium px-3 py-2.5">Designation</th>
                    <th className="text-right font-medium px-3 py-2.5">Subjects</th>
                    <th className="text-right font-medium px-3 py-2.5">Sections</th>
                    <th className="text-right font-medium px-3 py-2.5">Students</th>
                    <th className="text-right font-medium px-3 py-2.5">Eligible</th>
                    <th className="text-right font-medium px-3 py-2.5">Not eligible</th>
                    <th className="text-right font-medium px-3 py-2.5">Data pending</th>
                    <th className="text-right font-medium px-3 py-2.5">Verified</th>
                    <th className="text-right font-medium px-3 py-2.5">Forwarded</th>
                    <th className="text-right font-medium px-3 py-2.5">Stale</th>
                    <th className="text-left font-medium px-3 py-2.5">TG scope</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.faculty.map((f) => (
                    <tr key={f.faculty_id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-semibold text-slate-800 whitespace-nowrap">{f.employee_id}</td>
                      <td className="px-3 py-2.5 text-slate-700">{f.full_name}</td>
                      <td className="px-3 py-2.5 text-slate-500">{f.designation}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{f.subjects}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{f.sections}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{f.students}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700">{f.eligible}</td>
                      <td className="px-3 py-2.5 text-right text-rose-700">{f.not_eligible}</td>
                      <td className="px-3 py-2.5 text-right text-amber-700">{f.data_pending}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700">{f.verified_rows}</td>
                      <td className="px-3 py-2.5 text-right text-blue-700">{f.forwarded_rows}</td>
                      <td className={`px-3 py-2.5 text-right ${f.stale_rows > 0 ? 'text-rose-700 font-semibold' : 'text-slate-400'}`}>
                        {f.stale_rows}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {f.tg_students > 0
                          ? [
                              f.tg_sections > 0 ? `${f.tg_sections} section(s)` : null,
                              f.tg_explicit_students > 0 ? `${f.tg_explicit_students} explicit` : null,
                              `${f.tg_students} student(s)`,
                            ].filter(Boolean).join(' · ')
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="flex flex-wrap items-center gap-4 text-[11px]">
            <Link to="/hod/students" className="inline-flex items-center gap-1 font-medium text-blue-600 hover:text-blue-800">
              Open student directory <ArrowRight size={13} />
            </Link>
            <span className="text-slate-400">
              Completeness means fees status, ERP attendance totals and all four dues columns are present.
              {t && t.with_remarks > 0 ? ` ${t.with_remarks} student(s) have TG remarks.` : ''}
            </span>
          </div>

          <p className="text-[10px] text-slate-400">
            This phase is department-wide read-only monitoring. Approval decisions, form forwarding and certificate
            issuance are enabled in the workflow phase. All figures above come from the central database.
          </p>
        </>
      )}
    </div>
  );
};

export default HodOverview;
