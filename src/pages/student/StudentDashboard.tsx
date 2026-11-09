import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, BookOpen, CheckCircle2, Clock, GraduationCap, Loader2,
  RefreshCw, ShieldCheck, Users, Wallet, XCircle,
} from 'lucide-react';
import { api } from '../../api/client';

/* Student portal — self-scoped read model from GET /api/student/overview.
 * Identity comes from the authenticated session; there is no student-id input.
 * overall_status / next_action are derived progression hints, clearly labelled. */

interface SubjectRow {
  subject_code: string;
  subject_name: string;
  credits: number;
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
  faculty_names: string | null;
}

interface OverviewResponse {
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
    session_id: string;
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
  subjects: SubjectRow[];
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
    subjects_cleared: number;
    verified: number;
    forwarded: number;
    returned: number;
    blocked: number;
    data_pending: number;
    not_started: number;
    pending_verification: number;
    stale: number;
    eligible: number;
    not_eligible: number;
    eligibility_pending: number;
    not_evaluated: number;
    tg_data_status: string;
    tg_stage: string;
    hod_stage: string;
    fees_cleared: boolean | null;
    total_dues: number;
    effective_erp_pct: number | null;
    overall_status: string;
    next_action: string;
  };
}

const STATUS_META: Record<string, { label: string; cls: string; icon: React.ElementType }> = {
  CLEARED: { label: 'Clearance approved', cls: 'bg-emerald-50 border-emerald-200 text-emerald-900', icon: CheckCircle2 },
  IN_PROGRESS: { label: 'Clearance in progress', cls: 'bg-blue-50 border-blue-200 text-blue-900', icon: Clock },
  PENDING: { label: 'Clearance pending', cls: 'bg-slate-50 border-slate-200 text-slate-800', icon: Clock },
  RETURNED_FOR_CORRECTION: { label: 'Returned for correction', cls: 'bg-amber-50 border-amber-200 text-amber-900', icon: AlertTriangle },
  REJECTED: { label: 'Clearance rejected', cls: 'bg-rose-50 border-rose-200 text-rose-900', icon: XCircle },
  BLOCKED: { label: 'Clearance blocked', cls: 'bg-rose-50 border-rose-200 text-rose-900', icon: XCircle },
};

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

const StatTile: React.FC<{ label: string; value: React.ReactNode; sub?: string; tone?: string }> = ({ label, value, sub, tone }) => (
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
    <div className={`text-xl font-semibold leading-tight mt-0.5 ${tone ?? 'text-slate-900'}`}>{value}</div>
    {sub && <div className="text-[10px] text-slate-400 mt-0.5">{sub}</div>}
  </div>
);

export const StudentDashboard: React.FC = () => {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.get<OverviewResponse>('/api/student/overview'));
    } catch (err: any) {
      setError(err?.message || 'Could not load your clearance data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const s = data?.summary;
  const statusMeta = STATUS_META[s?.overall_status ?? 'PENDING'] ?? STATUS_META.PENDING;
  const StatusIcon = statusMeta.icon;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <GraduationCap size={20} className="text-blue-600" />
            My Clearance
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {data
              ? `${data.student.enrollment_number} · ${data.student.full_name} · Section ${data.student.section_name} · ${data.student.semester_name} · ${data.student.session_name}`
              : 'Loading your student record…'}
          </p>
        </div>
        <button
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-lg px-3 py-2"
        >
          {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-4 py-3 text-xs">
          <AlertTriangle size={15} className="mt-0.5" /> {error}
          <button className="ml-auto text-rose-500" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-10 justify-center">
          <Loader2 size={16} className="animate-spin" /> Loading your clearance record…
        </div>
      ) : !data ? (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-10 text-center">
          <GraduationCap size={24} className="mx-auto text-slate-300" />
          <p className="text-sm text-slate-600 mt-2">No student record is available for this account.</p>
        </div>
      ) : (
        <>
          <div className={`rounded-xl border px-4 py-3.5 flex items-start gap-3 ${statusMeta.cls}`}>
            <StatusIcon size={18} className="mt-0.5 shrink-0" />
            <div>
              <div className="text-sm font-semibold">{statusMeta.label}</div>
              <div className="text-xs mt-0.5 opacity-90">{s?.next_action}</div>
              <div className="text-[10px] mt-1 opacity-70">
                Derived from your live TG, subject and HOD records — not a manual status entry.
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-2.5">
            <StatTile
              label="Subjects cleared"
              value={`${s?.subjects_cleared ?? 0} / ${s?.subjects_total ?? 0}`}
              sub={`${s?.verified ?? 0} verified · ${s?.forwarded ?? 0} forwarded`}
              tone="text-emerald-700"
            />
            <StatTile label="TG data" value={s?.tg_data_status ?? '—'} sub={`TG stage: ${(s?.tg_stage ?? '—').replace(/_/g, ' ')}`} />
            <StatTile
              label="Fees"
              value={s?.fees_cleared === null || s?.fees_cleared === undefined ? '—' : s.fees_cleared ? 'Cleared' : 'Pending'}
              tone={s?.fees_cleared === true ? 'text-emerald-700' : s?.fees_cleared === false ? 'text-rose-700' : 'text-slate-900'}
            />
            <StatTile
              label="Total dues"
              value={`₹ ${inr(s?.total_dues ?? 0)}`}
              tone={(s?.total_dues ?? 0) > 0 ? 'text-rose-700' : 'text-slate-900'}
            />
            <StatTile label="ERP attendance" value={s?.effective_erp_pct === null || s?.effective_erp_pct === undefined ? '—' : `${s.effective_erp_pct}%`} />
            <StatTile
              label="Eligibility"
              value={`${s?.eligible ?? 0} / ${s?.subjects_total ?? 0}`}
              sub={`${s?.not_eligible ?? 0} not eligible · ${s?.eligibility_pending ?? 0} pending`}
              tone={(s?.not_eligible ?? 0) > 0 ? 'text-rose-700' : 'text-emerald-700'}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <section className="bg-white border border-slate-200 rounded-xl p-4">
              <h2 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-1.5">
                <Users size={15} className="text-slate-500" /> TG-owned record
              </h2>
              {data.tg_record ? (
                <div className="space-y-2 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Data status</span>
                    <span className={`font-medium ${
                      data.tg_record.data_status === 'COMPLETE' ? 'text-emerald-700' : 'text-amber-700'
                    }`}>{data.tg_record.data_status}</span>
                  </div>
                  <div className="flex justify-between"><span className="text-slate-500">ERP attendance</span><span className="font-medium text-slate-800">{data.tg_record.erp_attendance_present ?? '—'} / {data.tg_record.erp_attendance_total ?? '—'} ({data.tg_record.effective_pct === null ? '—' : `${data.tg_record.effective_pct}%`})</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Library</span><span className="font-medium text-slate-800">₹ {inr(data.tg_record.library_dues)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Hostel</span><span className="font-medium text-slate-800">₹ {inr(data.tg_record.hostel_dues)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Transport</span><span className="font-medium text-slate-800">₹ {inr(data.tg_record.transport_dues)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">Other</span><span className="font-medium text-slate-800">₹ {inr(data.tg_record.other_dues)}</span></div>
                  <div className="flex justify-between border-t border-slate-100 pt-1.5">
                    <span className="font-medium text-slate-700">Total dues</span>
                    <span className={`font-semibold ${data.tg_record.total_dues > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>₹ {inr(data.tg_record.total_dues)}</span>
                  </div>
                  {data.tg_record.tg_remarks && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 mt-1">
                      <div className="text-[9px] uppercase tracking-wide text-slate-500 font-semibold">TG remarks</div>
                      <div className="text-slate-800 mt-0.5">{data.tg_record.tg_remarks}</div>
                    </div>
                  )}
                  <div className="text-[9px] text-slate-400 pt-1">Updated {fmtDate(data.tg_record.updated_at)}</div>
                </div>
              ) : (
                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
                  No TG-owned record has been recorded for you yet. Fees, ERP attendance and dues will appear here after
                  your Teacher Guardian synchronizes them.
                </div>
              )}
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-4">
              <h2 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-1.5">
                <ShieldCheck size={15} className="text-slate-500" /> Clearance stages
              </h2>
              <div className="space-y-3 text-[11px]">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-slate-500">TG clearance</span>
                    <StageBadge stage={data.tg_clearance.tg_stage} />
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {data.tg_clearance.verified_at ? `Verified ${fmtDate(data.tg_clearance.verified_at)}` : 'Not verified yet'}
                  </div>
                  {data.tg_clearance.stale_reason && (
                    <div className="text-[10px] text-amber-700 mt-1">Stale: {data.tg_clearance.stale_reason}</div>
                  )}
                </div>
                <div className="border-t border-slate-100 pt-2.5">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-slate-500">Subject clearances</span>
                    <span className="font-medium text-slate-800">{s?.subjects_cleared} / {s?.subjects_total} cleared</span>
                  </div>
                  <div className="text-[10px] text-slate-500 space-y-0.5">
                    <div>{s?.verified} verified · {s?.forwarded} forwarded · {s?.pending_verification} pending verification</div>
                    <div>{s?.data_pending} data pending · {s?.returned} returned · {s?.blocked} blocked</div>
                    {s && s.stale > 0 && <div className="text-amber-700">{s.stale} stale after data changes</div>}
                  </div>
                </div>
                <div className="border-t border-slate-100 pt-2.5">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-slate-500">HOD approval</span>
                    <StageBadge stage={data.hod_approval.hod_stage} />
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {data.hod_approval.decided_at ? `Decided ${fmtDate(data.hod_approval.decided_at)}` : 'No decision recorded yet'}
                  </div>
                  {data.hod_approval.remarks && <div className="text-[10px] text-slate-600 mt-1">{data.hod_approval.remarks}</div>}
                </div>
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-4">
              <h2 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-1.5">
                <Wallet size={15} className="text-slate-500" /> What is pending
              </h2>
              <ul className="space-y-1.5 text-[11px]">
                {s && s.not_eligible > 0 && (
                  <li className="flex items-start gap-1.5 text-rose-700"><XCircle size={12} className="mt-0.5 shrink-0" /> {s.not_eligible} subject(s) not eligible</li>
                )}
                {s && s.eligibility_pending > 0 && (
                  <li className="flex items-start gap-1.5 text-amber-700"><Clock size={12} className="mt-0.5 shrink-0" /> {s.eligibility_pending} subject(s) awaiting eligibility data</li>
                )}
                {s && s.data_pending > 0 && (
                  <li className="flex items-start gap-1.5 text-amber-700"><BookOpen size={12} className="mt-0.5 shrink-0" /> {s.data_pending} subject clearance(s) with data pending</li>
                )}
                {s && s.returned > 0 && (
                  <li className="flex items-start gap-1.5 text-rose-700"><AlertTriangle size={12} className="mt-0.5 shrink-0" /> {s.returned} subject clearance(s) returned for correction</li>
                )}
                {s && s.blocked > 0 && (
                  <li className="flex items-start gap-1.5 text-rose-700"><XCircle size={12} className="mt-0.5 shrink-0" /> {s.blocked} subject clearance(s) blocked</li>
                )}
                {s && s.stale > 0 && (
                  <li className="flex items-start gap-1.5 text-amber-700"><AlertTriangle size={12} className="mt-0.5 shrink-0" /> {s.stale} subject clearance(s) marked stale</li>
                )}
                {s && s.tg_data_status !== 'COMPLETE' && (
                  <li className="flex items-start gap-1.5 text-amber-700"><Users size={12} className="mt-0.5 shrink-0" /> TG data is {s.tg_data_status.toLowerCase()}</li>
                )}
                {s && s.fees_cleared === false && (
                  <li className="flex items-start gap-1.5 text-rose-700"><Wallet size={12} className="mt-0.5 shrink-0" /> Fees pending</li>
                )}
                {s && s.total_dues > 0 && (
                  <li className="flex items-start gap-1.5 text-rose-700"><Wallet size={12} className="mt-0.5 shrink-0" /> ₹ {inr(s.total_dues)} outstanding dues</li>
                )}
                {s && s.subjects_cleared === s.subjects_total && s.tg_data_status === 'COMPLETE' && s.total_dues === 0 && s.hod_stage === 'PENDING' && (
                  <li className="flex items-start gap-1.5 text-blue-700"><Clock size={12} className="mt-0.5 shrink-0" /> Awaiting HOD approval</li>
                )}
                {s && s.overall_status === 'CLEARED' && (
                  <li className="flex items-start gap-1.5 text-emerald-700"><CheckCircle2 size={12} className="mt-0.5 shrink-0" /> No pending clearance items</li>
                )}
              </ul>
            </section>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">My subjects</h2>
              <span className="text-[11px] text-slate-500">Eligibility and clearance state are verified per subject</span>
            </div>
            {data.subjects.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">No subject clearance rows yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="text-left font-medium px-4 py-2.5">Subject</th>
                      <th className="text-left font-medium px-3 py-2.5">Faculty</th>
                      <th className="text-left font-medium px-3 py-2.5">Clearance</th>
                      <th className="text-left font-medium px-3 py-2.5">Eligibility</th>
                      <th className="text-right font-medium px-3 py-2.5">Attendance</th>
                      <th className="text-right font-medium px-3 py-2.5">MST</th>
                      <th className="text-right font-medium px-3 py-2.5">Assignments</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.subjects.map((subject) => (
                      <tr key={subject.subject_code} className={subject.stale_reason ? 'bg-amber-50/40' : undefined}>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-800">{subject.subject_code}</div>
                          <div className="text-slate-400 max-w-[200px] truncate">{subject.subject_name}</div>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 max-w-[130px] truncate">{subject.faculty_names ?? '—'}</td>
                        <td className="px-3 py-2.5">
                          <StageBadge stage={subject.faculty_stage} />
                          {subject.stale_reason && <div className="text-[9px] text-amber-700 mt-0.5">stale</div>}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">{subject.eligibility_status ?? 'not evaluated'}</td>
                        <td className="px-3 py-2.5 text-right text-slate-700">
                          {subject.attendance_pct === null || subject.attendance_pct === undefined ? '—' : `${Number(subject.attendance_pct)}%`}
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-700">
                          {subject.mst_final_marks === null || subject.mst_final_marks === undefined ? '—' : Number(subject.mst_final_marks)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-700">
                          {subject.assignments_completed === null || subject.assignments_required === null
                            ? '—' : `${subject.assignments_completed}/${subject.assignments_required}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-4">
            <h2 className="text-sm font-semibold text-slate-900 mb-2.5">Workflow history</h2>
            {data.approval_actions.length === 0 ? (
              <p className="text-[11px] text-slate-400">No workflow actions have been recorded for your case yet.</p>
            ) : (
              <div className="space-y-1.5">
                {data.approval_actions.map((a) => (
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

          <p className="text-[10px] text-slate-400">
            This portal shows your own records only (identity from your signed-in session). Dues are the four TG-owned
            heads; fees status is reported separately. Clearance approved here means the HOD decision recorded in the
            central database — certificate download arrives with the certificate phase.
          </p>
        </>
      )}
    </div>
  );
};

export default StudentDashboard;
