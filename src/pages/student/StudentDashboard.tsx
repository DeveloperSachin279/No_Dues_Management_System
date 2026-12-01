import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, Award, Beaker, BookOpen, Calendar, CheckCircle2, ChevronDown,
  ChevronRight, Clock, FileSpreadsheet, FileText, GraduationCap,
  HelpCircle, Layers, Loader2, RefreshCw, ShieldCheck, Users, Wallet, XCircle,
} from 'lucide-react';
import { api } from '../../api/client';

/* Student portal — self-scoped read model from GET /api/student/overview.
 * Identity comes from the authenticated session; there is no student-id input.
 * overall_status / next_action are derived progression hints, clearly labelled. */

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
  mst_1?: SheetDataMST | null;
  mst_2?: SheetDataMST | null;
  mst_total_70?: number | null;
  mst_scaled_20?: number | null;
  is_major_project?: boolean;
  attendance_pa?: string | null;
  final_submit?: string | null;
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
  sheet_data?: SheetDataPayload | null;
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
    tg_name?: string | null;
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
    tg_name?: string | null;
    tg_remarks: string | null;
    sheet_data?: {
      source?: string;
      fee_raw?: string;
      total_attendance?: number | null;
      max_attendance?: number | null;
      application_attendance?: number | null;
      syllabus_attendance?: number | null;
      double_attendance?: number | null;
      super50_attendance?: number | null;
      approved_internship?: string | null;
      attendance_pct?: number | null;
      pua_raw?: string;
      form_submitted_raw?: string;
      major_project_final_submit?: string | null;
      rgpv_assessment?: {
        ad501?: number | null;
        ad502?: number | null;
        ad503?: number | null;
        ad504?: number | null;
        ad701?: number | null;
        ad702?: number | null;
        ad703?: number | null;
        status?: string;
      } | null;
    } | null;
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
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-2xs">
    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
    <div className={`text-xl font-semibold leading-tight mt-0.5 ${tone ?? 'text-slate-900'}`}>{value}</div>
    {sub && <div className="text-[10px] text-slate-400 mt-0.5">{sub}</div>}
  </div>
);

export const StudentDashboard: React.FC = () => {
  const [searchParams] = useSearchParams();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedSubject, setExpandedSubject] = useState<string | null>(() => searchParams.get('subjectCode'));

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

  // Stepper Calculation
  const totalSubjects = s?.subjects_total ?? 0;
  const clearedSubjects = s?.subjects_cleared ?? 0;
  const allSubjectsCleared = totalSubjects > 0 && clearedSubjects >= totalSubjects;

  const tgStage = s?.tg_stage ?? 'NOT_STARTED';
  const isTgVerified = ['VERIFIED', 'FORWARDED'].includes(tgStage);
  const isTgForwarded = tgStage === 'FORWARDED';

  const hodStage = s?.hod_stage ?? 'PENDING';
  const isHodApproved = ['APPROVED', 'FORM_FORWARDED', 'CERTIFICATE_ISSUED'].includes(hodStage);

  return (
    <div className="space-y-5">
      {/* Page Title */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <GraduationCap size={22} className="text-blue-600" />
            Student Clearance & Academic Record Portal
          </h1>
          <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            {data ? (
              <>
                <span className="font-semibold text-slate-800">{data.student.full_name}</span>
                <span>·</span>
                <span>{data.student.enrollment_number}</span>
                <span>·</span>
                <span>Section {data.student.section_name}</span>
                <span>·</span>
                <span>{data.student.semester_name}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 font-semibold">
                  TG: {data.student.tg_name || data.tg_record?.tg_name || 'Not Assigned'}
                </span>
              </>
            ) : (
              'Loading your student record…'
            )}
          </div>
        </div>
        <button
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-lg px-3 py-2 shadow-2xs"
        >
          {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-4 py-3 text-xs">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {error}
          <button className="ml-auto text-rose-500 font-semibold" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-16 justify-center">
          <Loader2 size={18} className="animate-spin text-blue-600" /> Loading your complete clearance records…
        </div>
      ) : !data ? (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-12 text-center shadow-2xs">
          <GraduationCap size={28} className="mx-auto text-slate-300" />
          <p className="text-sm font-semibold text-slate-700 mt-2">No student record found.</p>
          <p className="text-xs text-slate-400 mt-0.5">Contact the department office to verify your account registration.</p>
        </div>
      ) : (
        <>
          {/* ----------------- CLEARANCE STEPPER (PIPELINE VISIBILITY) ----------------- */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
            <div className="text-xs font-bold text-slate-700 uppercase tracking-wide flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <ShieldCheck size={16} className="text-blue-600" />
                Clearance Workflow Progression
              </span>
              <span className="text-[10px] font-semibold text-slate-400 lowercase">
                3-stage approval pipeline
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
              {/* Step 1: Faculty Subject Clearances */}
              <div className={`p-3 rounded-xl border transition-all ${
                allSubjectsCleared
                  ? 'bg-emerald-50/70 border-emerald-300 text-emerald-900'
                  : 'bg-blue-50/50 border-blue-200 text-blue-900'
              }`}>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider">Step 1: Faculty Clearance</span>
                  {allSubjectsCleared ? (
                    <CheckCircle2 size={14} className="text-emerald-600" />
                  ) : (
                    <Clock size={14} className="text-blue-600" />
                  )}
                </div>
                <div className="text-sm font-bold mt-1">
                  {allSubjectsCleared ? 'All Subjects Cleared' : `${clearedSubjects} / ${totalSubjects} Subjects Cleared`}
                </div>
                <div className="text-[10px] opacity-80 mt-0.5">
                  {allSubjectsCleared ? 'Verified by all subject faculties' : 'Pending verification by remaining faculties'}
                </div>
              </div>

              {/* Step 2: TG Review */}
              <div className={`p-3 rounded-xl border transition-all ${
                isTgForwarded
                  ? 'bg-emerald-50/70 border-emerald-300 text-emerald-900'
                  : isTgVerified
                  ? 'bg-blue-50/70 border-blue-300 text-blue-900'
                  : allSubjectsCleared
                  ? 'bg-amber-50/70 border-amber-200 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-500 opacity-80'
              }`}>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider">Step 2: TG Verification</span>
                  {isTgForwarded ? (
                    <CheckCircle2 size={14} className="text-emerald-600" />
                  ) : (
                    <Clock size={14} className="text-amber-600" />
                  )}
                </div>
                <div className="text-sm font-bold mt-1">
                  {isTgForwarded ? 'Forwarded to HOD' : isTgVerified ? 'TG Verified' : allSubjectsCleared ? 'In TG Review' : 'Locked (Awaiting Subjects)'}
                </div>
                <div className="text-[10px] opacity-80 mt-0.5">
                  Projects, Attendance, PUA & Dues verification
                </div>
              </div>

              {/* Step 3: HOD Approval */}
              <div className={`p-3 rounded-xl border transition-all ${
                isHodApproved
                  ? 'bg-emerald-50/70 border-emerald-300 text-emerald-900'
                  : isTgForwarded
                  ? 'bg-indigo-50/70 border-indigo-200 text-indigo-900'
                  : 'bg-slate-50 border-slate-200 text-slate-500 opacity-80'
              }`}>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider">Step 3: HOD Final Decision</span>
                  {isHodApproved ? (
                    <Award size={14} className="text-emerald-600" />
                  ) : (
                    <Clock size={14} className="text-slate-400" />
                  )}
                </div>
                <div className="text-sm font-bold mt-1">
                  {isHodApproved ? 'Clearance Approved' : isTgForwarded ? 'Awaiting HOD Sign-Off' : 'Pending Previous Steps'}
                </div>
                <div className="text-[10px] opacity-80 mt-0.5">
                  Final departmental sign-off and certificate issuance
                </div>
              </div>
            </div>
          </div>

          {/* Status Alert Banner */}
          <div className={`rounded-xl border px-4 py-3.5 flex items-start gap-3 shadow-2xs ${statusMeta.cls}`}>
            <StatusIcon size={20} className="mt-0.5 shrink-0" />
            <div>
              <div className="text-sm font-bold">{statusMeta.label}</div>
              <div className="text-xs mt-0.5 opacity-90">{s?.next_action}</div>
            </div>
          </div>

          {/* KPI Tiles */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <StatTile
              label="Subjects Cleared"
              value={`${clearedSubjects} / ${totalSubjects}`}
              sub={allSubjectsCleared ? '100% Cleared' : `${totalSubjects - clearedSubjects} Pending`}
              tone={allSubjectsCleared ? 'text-emerald-700' : 'text-slate-900'}
            />
            <StatTile
              label="TG Stage"
              value={tgStage.replace(/_/g, ' ')}
              tone={isTgForwarded ? 'text-emerald-700' : 'text-slate-900'}
            />
            <StatTile
              label="Fees"
              value={s?.fees_cleared === null || s?.fees_cleared === undefined ? '—' : s.fees_cleared ? 'Cleared' : 'Pending'}
              tone={s?.fees_cleared === true ? 'text-emerald-700' : s?.fees_cleared === false ? 'text-rose-700' : 'text-slate-900'}
            />
            <StatTile
              label="Total Dues"
              value={`₹ ${inr(s?.total_dues ?? 0)}`}
              tone={(s?.total_dues ?? 0) > 0 ? 'text-rose-700' : 'text-emerald-700'}
            />
            <StatTile
              label="Total Attendance"
              value={
                data.tg_record?.erp_attendance_present !== null && data.tg_record?.erp_attendance_present !== undefined
                  ? `${data.tg_record.erp_attendance_present}${data.tg_record.erp_attendance_total ? ` / ${data.tg_record.erp_attendance_total}` : ''}`
                  : (s?.effective_erp_pct === null || s?.effective_erp_pct === undefined ? '—' : `${s.effective_erp_pct}%`)
              }
              sub={s?.effective_erp_pct !== null && s?.effective_erp_pct !== undefined ? `${s.effective_erp_pct}% ERP` : undefined}
              tone={(s?.effective_erp_pct ?? 100) < 75 && s?.effective_erp_pct !== null ? 'text-rose-700' : 'text-sky-700'}
            />
            <StatTile
              label="HOD Stage"
              value={hodStage.replace(/_/g, ' ')}
              tone={isHodApproved ? 'text-emerald-700' : 'text-slate-900'}
            />
          </div>

          {/* ----------------- SECTION A: SUBJECT-WISE ASSESSMENTS & CLEARANCES ----------------- */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <GraduationCap size={16} className="text-blue-600" />
                  My Subjects & Academic Assessments (1:1 Sheet Breakdown)
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Click any subject to inspect MST marks, COs, Attendance, Assignments (A1-A5), and Lab records.
                </p>
              </div>
              <span className="text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg px-2.5 py-1">
                {clearedSubjects} of {totalSubjects} Cleared
              </span>
            </div>

            <div className="divide-y divide-slate-100">
              {data.subjects.map((sub) => {
                const sheet = sub.sheet_data;
                const isExpanded = expandedSubject === sub.subject_code;
                const isCleared = ['VERIFIED', 'FORWARDED'].includes(sub.faculty_stage);

                const mst1Score = sheet?.mst_1?.total_28 ?? null;
                const scaledScore = sheet?.mst_scaled_20 ?? (sub.mst_final_marks ? Number(sub.mst_final_marks) : null);
                const attComb = sheet?.attendance?.combined_pct ?? (sub.attendance_pct ? Number(sub.attendance_pct) : null);

                // Accurate raw totals calculation across assessments
                const isCompactProj = !!sheet?.is_major_project;
                const hasMst = !isCompactProj && (sheet?.has_mst ?? (sub.subject_code !== 'AD506'));
                const hasTheoryAtt = !isCompactProj && (sheet?.has_theory_att ?? (sub.subject_code !== 'AD506'));
                const hasAssignments = !isCompactProj && (sheet?.has_assignments ?? (Array.isArray(sheet?.assignments) ? sheet.assignments.length > 0 : sub.subject_code !== 'AD506'));
                const hasLabs = !isCompactProj && (sheet?.has_labs ?? (Array.isArray(sheet?.lab_records) ? sheet.lab_records.length > 0 : sub.subject_code !== 'AD504'));
                const hasViva = !isCompactProj && (sheet?.has_viva ?? !['AD504', 'AD506'].includes(sub.subject_code));
                const hasUnits = !isCompactProj && (sheet?.has_units ?? (Array.isArray(sheet?.additional_assessment?.units) ? sheet.additional_assessment.units.length > 0 : sub.subject_code !== 'AD506'));

                const assignmentSum = sheet?.assignments?.reduce((acc: number, a: any) => acc + (Number(a.marks) || 0), 0) ?? 0;
                const labSum = sheet?.lab_records?.reduce((acc: number, l: any) => acc + (Number(l.marks) || 0), 0) ?? 0;
                const unitSum = sheet?.additional_assessment?.units?.reduce((acc: number, u: any) => acc + (Number(u.marks) || 0), 0) ?? 0;

                return (
                  <div key={sub.subject_code} className="transition-colors hover:bg-slate-50/50">
                    {/* Header Row */}
                    <div
                      className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 cursor-pointer"
                      onClick={() => setExpandedSubject(isExpanded ? null : sub.subject_code)}
                    >
                      <div className="min-w-[200px]">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-slate-900">{sub.subject_code}</span>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-xs font-semibold text-slate-700">{sub.subject_name}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2">
                          <span>Faculty: <strong className="text-slate-700">{sub.faculty_names ?? 'Assigned Teacher'}</strong></span>
                          <span>·</span>
                          <span>{sub.credits} Credits</span>
                        </div>
                      </div>

                      {/* Quick Summary Badges */}
                      <div className="flex flex-wrap items-center gap-2.5 sm:gap-4 text-xs">
                        {isCompactProj ? (
                          <div className="flex items-center gap-3 text-right">
                            <div>
                              <span className="text-[10px] text-slate-400 block">Att. (P/A)</span>
                              <span className={`font-bold ${
                                (sheet?.attendance_pa || sheet?.section) === 'P' ? 'text-emerald-700'
                                : (sheet?.attendance_pa || sheet?.section) === 'A' ? 'text-rose-600'
                                : 'text-slate-600'
                              }`}>
                                {(sheet?.attendance_pa || sheet?.section) || 'Pending'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-400 block">Final Submit</span>
                              <span className={`font-bold ${sheet?.final_submit ? 'text-emerald-700' : 'text-amber-700'}`}>
                                {sheet?.final_submit || 'Pending'}
                              </span>
                            </div>
                          </div>
                        ) : (
                        <>
                        {/* Attendance */}
                        <div className="text-right">
                          <span className="text-[10px] text-slate-400 block">{hasTheoryAtt ? 'Attendance' : 'Practical Att.'}</span>
                          <span className={`font-bold ${attComb !== null && attComb < 75 ? 'text-rose-600' : 'text-slate-800'}`}>
                            {attComb !== null ? `${attComb}%` : '—'}
                          </span>
                        </div>

                        {/* MST Scaled (only if subject has MST) */}
                        {hasMst && (
                          <div className="text-right">
                            <span className="text-[10px] text-slate-400 block">MST Scaled</span>
                            <span className="font-bold text-indigo-700">
                              {scaledScore !== null ? `${scaledScore}/20` : '—'}
                            </span>
                          </div>
                        )}

                        {/* Assignments (only if subject has Assignments) */}
                        {hasAssignments && (
                          <div className="text-right">
                            <span className="text-[10px] text-slate-400 block">Assignments</span>
                            <span className="font-bold text-emerald-700">
                              {sheet?.assignments_completed ?? sub.assignments_completed ?? 0} / 5
                            </span>
                          </div>
                        )}

                        {/* Regular Labs (only if subject has Labs — hidden for Theory-only AD504) */}
                        {hasLabs && (
                          <div className="text-right">
                            <span className="text-[10px] text-slate-400 block">Labs</span>
                            <span className="font-bold text-blue-700">
                              {sheet?.lab_completed ?? 0} / 10
                            </span>
                          </div>
                        )}
                        </>
                        )}

                        {/* Clearance Stage */}
                        <div className="min-w-[90px] text-center">
                          <StageBadge stage={sub.faculty_stage} />
                        </div>

                        <button className="text-slate-400 hover:text-slate-600 p-1">
                          {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                        </button>
                      </div>
                    </div>

                    {/* Faculty Correction Remarks (if returned) */}
                    {sub.faculty_stage === 'RETURNED_FOR_CORRECTION' && sub.remarks && (
                      <div className="mx-5 mb-3 bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800 flex items-start gap-2">
                        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-rose-600" />
                        <div>
                          <strong>Faculty Correction Request:</strong> {sub.remarks}
                        </div>
                      </div>
                    )}

                    {/* Expandable 1:1 Sheet Assessment Cards */}
                    {isExpanded && (
                      <div className="px-5 pb-5 pt-1 space-y-3 bg-slate-50/70 border-t border-slate-100">
                        <div className="text-xs font-bold text-slate-700 uppercase tracking-wide flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <Layers size={14} className="text-blue-600" />
                            Official SIS Assessment Breakdown
                          </span>
                          <span className="text-[10px] text-slate-400 font-normal">
                            Synced from SISTec Master Sheet
                          </span>
                        </div>

                        {/* CARD 1: Major Project OR MST Examination Record */}
                        {sheet?.is_major_project ? (
                          <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs space-y-2">
                            <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                              <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                                <GraduationCap size={14} className="text-indigo-600" /> Major Project Submission Status
                              </span>
                              <span className="text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-0.5 rounded">
                                Final Project Evaluation
                              </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                              <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg p-3">
                                <div>
                                  <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold block">Attendance (P/A · Google Sheet)</span>
                                  <span className="text-sm font-bold text-slate-900 mt-0.5 block">
                                    {(sheet.attendance_pa || sheet.section) === 'P'
                                      ? 'P (Present)'
                                      : (sheet.attendance_pa || sheet.section) === 'A'
                                      ? 'A (Absent)'
                                      : (sheet.attendance_pa || sheet.section || 'Not Marked')}
                                  </span>
                                </div>
                                <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                                  (sheet.attendance_pa || sheet.section) === 'P'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : (sheet.attendance_pa || sheet.section) === 'A'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}>
                                  {(sheet.attendance_pa || sheet.section) || '—'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg p-3">
                                <div>
                                  <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold block">Final Submit Status (Google Sheet)</span>
                                  <span className="text-sm font-bold text-slate-900 mt-0.5 block">
                                    {sheet.final_submit ? sheet.final_submit : 'Pending Submission'}
                                  </span>
                                </div>
                                <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                                  sheet.final_submit ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}>
                                  {sheet.final_submit ? '✓ Recorded' : 'Awaiting Update'}
                                </span>
                              </div>
                            </div>
                          </div>
                        ) : (
                        <>
                        {/* CARD 1: MST Examination Record (only when subject has MST) */}
                        {hasMst && (
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs space-y-2.5">
                          <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                            <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                              <GraduationCap size={14} className="text-blue-600" /> MST Examination Record
                            </span>
                            <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
                              Scaled Internal: 20 Marks
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                            {/* MST 1 */}
                            <div className="bg-slate-50/80 border border-slate-200 rounded-lg p-2.5">
                              <div className="flex justify-between text-[10px] font-semibold text-slate-500">
                                <span>MST I</span>
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                  sheet?.mst_1?.present === 'P'
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                    : sheet?.mst_1?.present === 'A'
                                    ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                    : 'bg-slate-100 text-slate-500 border border-slate-200'
                                }`}>
                                  {sheet?.mst_1?.present === 'P' ? 'Present' : (sheet?.mst_1?.present === 'A' ? 'Absent' : (sheet?.mst_1?.present || 'Pending'))}
                                </span>
                              </div>
                              <div className="text-sm font-bold text-slate-900 mt-0.5">
                                {sheet?.mst_1?.total_28 ?? '—'} <span className="text-xs font-normal text-slate-500">/ 28</span>
                              </div>
                              <div className="text-[10px] text-slate-500 mt-1 flex gap-3 border-t border-slate-200/60 pt-1">
                                <span>CO1: <strong className="text-slate-800">{sheet?.mst_1?.co1 ?? '—'}</strong>/14</span>
                                <span>CO2: <strong className="text-slate-800">{sheet?.mst_1?.co2 ?? '—'}</strong>/14</span>
                              </div>
                            </div>

                            {/* MST 2 */}
                            <div className="bg-slate-50/80 border border-slate-200 rounded-lg p-2.5">
                              <div className="flex justify-between text-[10px] font-semibold text-slate-500">
                                <span>MST II</span>
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                  sheet?.mst_2?.present === 'P'
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                    : sheet?.mst_2?.present === 'A'
                                    ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                    : 'bg-slate-100 text-slate-500 border border-slate-200'
                                }`}>
                                  {sheet?.mst_2?.present === 'P' ? 'Present' : (sheet?.mst_2?.present === 'A' ? 'Absent' : (sheet?.mst_2?.present || 'Pending'))}
                                </span>
                              </div>
                              <div className="text-sm font-bold text-slate-900 mt-0.5">
                                {sheet?.mst_2?.total_42 ?? '—'} <span className="text-xs font-normal text-slate-500">/ 42</span>
                              </div>
                              <div className="text-[10px] text-slate-500 mt-1 flex gap-2 border-t border-slate-200/60 pt-1">
                                <span>CO3: <strong className="text-slate-800">{sheet?.mst_2?.co3 ?? '—'}</strong>/14</span>
                                <span>CO4: <strong className="text-slate-800">{sheet?.mst_2?.co4 ?? '—'}</strong>/14</span>
                                <span>CO5: <strong className="text-slate-800">{sheet?.mst_2?.co5 ?? '—'}</strong>/14</span>
                              </div>
                            </div>
                          </div>

                          {/* Scaled Result */}
                          <div className="bg-indigo-50/50 border border-indigo-100 rounded-lg p-2.5 flex items-center justify-between text-xs">
                            <div>
                              <span className="text-[10px] text-slate-500 block">Cumulative Raw Total</span>
                              <strong className="text-slate-800 font-semibold">{sheet?.mst_total_70 ?? '—'}</strong> / 70
                            </div>
                            <div className="text-right">
                              <span className="text-[10px] text-indigo-700 font-bold uppercase block">Official Scaled Internal (Col O)</span>
                              <strong className="text-indigo-900 text-base font-extrabold">{sheet?.mst_scaled_20 ?? '—'}</strong> / 20
                              {sheet?.mst_scaled_20 !== null && sheet?.mst_scaled_20 !== undefined && (
                                <span className={`ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                  sheet.mst_scaled_20 >= 7 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                                }`}>
                                  {sheet.mst_scaled_20 >= 7 ? 'PASS' : 'FAIL'}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        )}

                        {/* CARD 2: Attendance Register */}
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs space-y-2">
                          <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                            <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                              <Calendar size={14} className="text-sky-600" /> Attendance Register
                            </span>
                            <span className="text-[10px] font-semibold text-slate-500">Threshold: 75%</span>
                          </div>

                          <div className={`grid ${hasTheoryAtt ? 'grid-cols-4' : 'grid-cols-2'} gap-2 text-center text-xs`}>
                            {hasTheoryAtt && (
                              <div className="bg-slate-50 p-2 rounded-lg border border-slate-200">
                                <div className="text-[9px] text-slate-400 font-semibold">Theory Att.</div>
                                <div className="font-bold text-slate-800 mt-0.5">{sheet?.attendance?.th_pct !== null && sheet?.attendance?.th_pct !== undefined ? `${sheet.attendance.th_pct}%` : '—'}</div>
                              </div>
                            )}
                            <div className="bg-slate-50 p-2 rounded-lg border border-slate-200">
                              <div className="text-[9px] text-slate-400 font-semibold">Practical Att.</div>
                              <div className="font-bold text-slate-800 mt-0.5">{sheet?.attendance?.pr_pct !== null && sheet?.attendance?.pr_pct !== undefined ? `${sheet.attendance.pr_pct}%` : '—'}</div>
                            </div>
                            {hasTheoryAtt && (
                              <div className={`p-2 rounded-lg border font-bold ${
                                (sheet?.attendance?.combined_pct ?? 0) >= 75 ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'
                              }`}>
                                <div className="text-[9px] font-bold uppercase">Combined</div>
                                <div className="text-sm font-extrabold mt-0.5">{sheet?.attendance?.combined_pct !== null && sheet?.attendance?.combined_pct !== undefined ? `${sheet.attendance.combined_pct}%` : '—'}</div>
                              </div>
                            )}
                            <div className="bg-indigo-50/60 p-2 rounded-lg border border-indigo-200 text-indigo-900">
                              <div className="text-[9px] font-bold uppercase">Marks (10)</div>
                              <div className="text-sm font-extrabold mt-0.5">{sheet?.attendance?.marks_10 !== null && sheet?.attendance?.marks_10 !== undefined ? `${sheet.attendance.marks_10}/10` : '—'}</div>
                            </div>
                          </div>
                        </div>

                        {/* CARD 3: Assignments (A1 - A5) — only when subject has Assignments */}
                        {hasAssignments && (
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs space-y-2">
                          <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                            <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                              <BookOpen size={14} className="text-emerald-600" /> Assignment Record (A1 - A5)
                            </span>
                            <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                              Total: {assignmentSum} / 100 · Scaled: {sheet?.assignments_total ?? Math.round(assignmentSum / 20)} / 5
                            </span>
                          </div>

                          <div className="grid grid-cols-5 gap-1.5 text-center text-xs">
                            {(sheet?.assignments && sheet.assignments.length === 5
                              ? sheet.assignments
                              : [1, 2, 3, 4, 5].map((i) => ({ name: `A${i}`, marks: null, max: 20 }))
                            ).map((asg) => {
                              const hasMark = asg.marks !== null && asg.marks !== undefined;
                              return (
                                <div key={asg.name} className={`p-2 rounded-lg border ${
                                  hasMark && asg.marks! > 0 ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-bold' : 'bg-slate-50 border-slate-200 text-slate-400'
                                }`}>
                                  <div className="text-[9px] font-bold">{asg.name}</div>
                                  <div className="text-xs mt-0.5">{hasMark ? asg.marks : '—'}</div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                        )}

                        {/* CARD 4: Lab Record (Experiments 1 - 10) — only when subject has Labs */}
                        {hasLabs && (
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs space-y-2.5">
                          <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                            <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                              <Beaker size={14} className="text-blue-600" /> Lab Record (Experiments 1 - 10 · 10 Marks Each)
                            </span>
                            <span className="text-[10px] font-bold text-blue-800 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                              Total: {labSum} / 100 · Scaled: {sheet?.lab_total ?? Math.round(labSum / 20)} / 5 · Completed: {sheet?.lab_completed ?? 0} / 10
                            </span>
                          </div>

                          <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5 text-center text-xs">
                            {(sheet?.lab_records && sheet.lab_records.length === 10
                              ? sheet.lab_records
                              : Array.from({ length: 10 }, (_, i) => ({ name: `Lab_${i + 1}`, marks: null, max: 10 }))
                            ).map((lab) => {
                              const hasMark = lab.marks !== null && lab.marks !== undefined;
                              return (
                                <div
                                  key={lab.name}
                                  className={`p-2 rounded-lg border text-center transition-all ${
                                    hasMark && lab.marks! > 0
                                      ? 'bg-blue-50/70 border-blue-200 text-blue-900 font-bold'
                                      : 'bg-slate-50 border-slate-200 text-slate-400'
                                  }`}
                                >
                                  <div className="text-[9px] font-semibold text-slate-500">{lab.name.replace('_', ' ')}</div>
                                  <div className="text-xs font-bold mt-1">
                                    {hasMark ? lab.marks : '—'}
                                  </div>
                                  <div className="text-[8px] text-slate-400 mt-0.5">/ 10</div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                        )}

                        {/* CARD 5: Internal Viva & Additional Unit Assessment */}
                        {(hasViva || hasUnits) && (
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs space-y-2.5">
                          <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                            <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                              <FileText size={14} className="text-indigo-600" />{' '}
                              {hasViva ? 'Internal Viva & Additional Unit Assessment (5 Units)' : 'Additional Unit Assessment (5 Units)'}
                            </span>
                            {hasUnits && (
                              <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
                                Units Total: {unitSum} / 50 · Scaled: {sheet?.additional_assessment?.total ?? Math.round(unitSum / 5)} / 10
                              </span>
                            )}
                          </div>

                          {hasViva && (
                            <div className="flex flex-wrap items-center gap-3">
                              <div className="flex-1 min-w-[200px] bg-gradient-to-r from-indigo-50 to-purple-50 border border-indigo-200 rounded-lg p-2.5 flex items-center justify-between">
                                <div>
                                  <div className="text-[10px] font-bold text-indigo-900 uppercase">Internal Viva (10)</div>
                                  <div className="text-[9px] text-indigo-600">Oral examination assessment</div>
                                </div>
                                <div className="text-base font-extrabold text-indigo-900">
                                  {sheet?.internal_viva !== null && sheet?.internal_viva !== undefined
                                    ? `${sheet.internal_viva} / 10`
                                    : '— / 10'}
                                </div>
                              </div>
                            </div>
                          )}

                          {hasUnits && (
                          <div className="grid grid-cols-5 gap-1.5 text-center text-xs">
                            {(sheet?.additional_assessment?.units && sheet.additional_assessment.units.length === 5
                              ? sheet.additional_assessment.units
                              : [1, 2, 3, 4, 5].map((u) => ({ name: `UNIT ${u}`, marks: null, max: 10 }))
                            ).map((u) => {
                              const hasMark = u.marks !== null && u.marks !== undefined;
                              return (
                                <div
                                  key={u.name}
                                  className={`p-2 rounded-lg border text-center ${
                                    hasMark && u.marks! > 0
                                      ? 'bg-indigo-50/70 border-indigo-200 text-indigo-900 font-bold'
                                      : 'bg-slate-50 border-slate-200 text-slate-400'
                                  }`}
                                >
                                  <div className="text-[9px] font-semibold text-slate-500">{u.name}</div>
                                  <div className="text-xs font-bold mt-1">
                                    {hasMark ? u.marks : '—'}
                                  </div>
                                  <div className="text-[8px] text-slate-400 mt-0.5">/ 10</div>
                                </div>
                              );
                            })}
                          </div>
                          )}
                        </div>
                        )}
                        </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* ----------------- SECTION B: TEACHER GUARDIAN (TG) CLEARANCE & MASTER RECORD ----------------- */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            {/* Header with TG details and Department */}
            <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-slate-50 via-blue-50/20 to-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="p-1.5 bg-blue-600 text-white rounded-lg shadow-2xs">
                    <Users size={16} />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      Teacher Guardian (TG) Master Verification
                      <span className="text-[10px] font-semibold bg-blue-100 text-blue-800 border border-blue-200 px-2 py-0.5 rounded-full">
                        Department TG Sheet Record
                      </span>
                    </h2>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      DEPARTMENT OF CSE-ARTIFICIAL INTELLIGENCE & DATA SCIENCE · Official Clearance Register
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="text-right">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Assigned TG</div>
                  <div className="text-xs font-bold text-slate-800">
                    {data.student.tg_name || data.tg_record?.tg_name || 'Not Assigned'}
                  </div>
                </div>
                <span className="inline-flex items-center text-xs font-bold bg-slate-100 border border-slate-300 text-slate-700 px-2.5 py-1 rounded-lg">
                  Sec {data.student.section_name || 'A'}
                </span>
              </div>
            </div>

            <div className="p-5 space-y-4">
              {/* PRIMARY TG SHEET 4-PILLAR METRICS (1:1 with SISTec Department TG Sheet) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {/* 1. Fee Status (Col: Fee -> Nil / Pending) */}
                {(() => {
                  const feeOk = data.tg_record?.fees_cleared === true;
                  const feePending = data.tg_record?.fees_cleared === false;
                  return (
                    <div className={`p-3.5 rounded-xl border flex flex-col justify-between ${
                      feeOk ? 'bg-emerald-50/50 border-emerald-200' : feePending ? 'bg-rose-50/60 border-rose-200' : 'bg-amber-50/50 border-amber-200'
                    }`}>
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                        <span>Institutional Fee</span>
                        <span className="text-[10px] font-bold bg-white/80 border border-slate-200 px-1.5 py-0.5 rounded text-slate-600">Fee</span>
                      </div>
                      <div className="my-2">
                        <div className={`text-2xl font-black ${feeOk ? 'text-emerald-700' : feePending ? 'text-rose-700' : 'text-amber-700'}`}>
                          {feeOk ? 'Nil' : feePending ? 'Pending' : 'Not Updated'}
                        </div>
                        <div className="text-[11px] font-medium text-slate-600 mt-0.5">
                          {feeOk ? 'All Institutional Dues Cleared' : feePending ? 'Fees Dues Outstanding' : 'Awaiting Fee Entry in TG Sheet'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-700 pt-1 border-t border-slate-200/70">
                        {feeOk ? <CheckCircle2 size={12} className="text-emerald-600" /> : <Clock size={12} className="text-amber-600" />}
                        {feeOk ? 'No Fee Dues (Nil)' : 'Accounts Verification Pending'}
                      </div>
                    </div>
                  );
                })()}

                {/* 2. Total Attendance (Attended / Max Classes + %) */}
                {(() => {
                  const tgRec = data.tg_record;
                  const tgSd = tgRec?.sheet_data;
                  const hasTotals = tgRec?.erp_attendance_present !== null && tgRec?.erp_attendance_present !== undefined;
                  const totalHeld = tgRec?.erp_attendance_total ?? tgSd?.max_attendance ?? null;
                  const pct = tgRec?.effective_pct ?? null;
                  const isGood = pct !== null && pct >= 75;
                  return (
                    <div className={`p-3.5 rounded-xl border flex flex-col justify-between ${
                      isGood ? 'bg-sky-50/50 border-sky-200' : pct !== null ? 'bg-amber-50/60 border-amber-200' : 'bg-slate-50 border-slate-200'
                    }`}>
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                        <span>Total Attendance</span>
                        <span className="text-[10px] font-bold text-sky-700 bg-sky-100/70 px-1.5 py-0.5 rounded">
                          {pct !== null ? `${pct}%` : 'ERP'}
                        </span>
                      </div>
                      <div className="my-2">
                        <div className={`text-2xl font-black ${isGood ? 'text-sky-700' : pct !== null ? 'text-amber-800' : 'text-slate-600'}`}>
                          {hasTotals
                            ? `${tgRec!.erp_attendance_present}${totalHeld ? ` / ${totalHeld}` : ''}`
                            : (pct !== null ? `${pct}%` : '—')}
                        </div>
                        <div className="text-[11px] font-medium text-slate-600 mt-0.5 space-y-0.5">
                          <div>
                            {tgSd?.syllabus_attendance !== null && tgSd?.syllabus_attendance !== undefined
                              ? `Syllabus: ${tgSd.syllabus_attendance}${tgSd.double_attendance ? ` + Double: ${tgSd.double_attendance}` : ''}${tgSd.application_attendance ? ` + App: ${tgSd.application_attendance}` : ''}`
                              : 'Semester Institutional Register'}
                          </div>
                          {(tgSd?.super50_attendance !== null && tgSd?.super50_attendance !== undefined) || tgSd?.approved_internship ? (
                            <div className="text-[10px] text-slate-500">
                              {tgSd?.super50_attendance !== null && tgSd?.super50_attendance !== undefined ? `Super 50: ${tgSd.super50_attendance}` : ''}
                              {tgSd?.super50_attendance !== null && tgSd?.super50_attendance !== undefined && tgSd?.approved_internship ? ' · ' : ''}
                              {tgSd?.approved_internship ? `Approved: ${tgSd.approved_internship}` : ''}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-700 pt-1 border-t border-slate-200/70">
                        {isGood ? <CheckCircle2 size={12} className="text-sky-600" /> : <AlertTriangle size={12} className="text-amber-600" />}
                        {pct === null ? 'Awaiting Attendance Entry' : isGood ? 'Standard (≥ 75%) Met' : `Below 75% Standard (${pct}%)`}
                      </div>
                    </div>
                  );
                })()}

                {/* 3. Pre University Assessment */}
                {(() => {
                  const pua = data.tg_record?.pua_cleared;
                  return (
                    <div className={`p-3.5 rounded-xl border flex flex-col justify-between ${
                      pua === true ? 'bg-indigo-50/50 border-indigo-200' : pua === false ? 'bg-rose-50/60 border-rose-200' : 'bg-amber-50/50 border-amber-200'
                    }`}>
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                        <span>Pre University Assessment</span>
                        <span className="text-[10px] font-bold text-indigo-700 bg-indigo-100/70 px-1.5 py-0.5 rounded">PUA</span>
                      </div>
                      <div className="my-2">
                        <div className={`text-2xl font-black ${pua === true ? 'text-indigo-700' : pua === false ? 'text-rose-700' : 'text-amber-700'}`}>
                          {pua === true ? 'Cleared' : pua === false ? 'Not Cleared' : 'Pending'}
                        </div>
                        <div className="text-[11px] font-medium text-slate-600 mt-0.5">
                          RGPV Assessment / PUA
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-700 pt-1 border-t border-slate-200/70">
                        {pua === true ? <CheckCircle2 size={12} className="text-indigo-600" /> : <Clock size={12} className="text-amber-600" />}
                        {pua === true ? 'PUA Status: Cleared' : pua === false ? 'PUA Status: Not Cleared' : 'PUA Evaluation Pending'}
                      </div>
                    </div>
                  );
                })()}

                {/* 4. No Dues Form Submitted (Yes/No) */}
                {(() => {
                  const formOk = data.tg_record?.form_submitted === true;
                  const formNo = data.tg_record?.form_submitted === false;
                  return (
                    <div className={`p-3.5 rounded-xl border flex flex-col justify-between ${
                      formOk ? 'bg-emerald-50/50 border-emerald-200' : formNo ? 'bg-rose-50/60 border-rose-200' : 'bg-amber-50/50 border-amber-200'
                    }`}>
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                        <span>No Dues Form Submitted</span>
                        <span className="text-[10px] font-bold text-slate-600 bg-white/80 border border-slate-200 px-1.5 py-0.5 rounded">Form</span>
                      </div>
                      <div className="my-2">
                        <div className={`text-2xl font-black ${formOk ? 'text-emerald-700' : formNo ? 'text-rose-700' : 'text-amber-700'}`}>
                          {formOk ? 'Yes' : formNo ? 'No' : 'Pending'}
                        </div>
                        <div className="text-[11px] font-medium text-slate-600 mt-0.5">
                          Physical Clearance Form (Yes/No)
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-700 pt-1 border-t border-slate-200/70">
                        {formOk ? <CheckCircle2 size={12} className="text-emerald-600" /> : <Clock size={12} className="text-amber-600" />}
                        {formOk ? 'Submitted to TG (Yes)' : 'Not Submitted Yet'}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* RGPV / PUA ASSESSMENT TEST MARKS CARD (Sem 5 AD-501..504 & Sem 7 AD-701..703) */}
              {data.tg_record?.sheet_data?.rgpv_assessment && (() => {
                const rgpv = data.tg_record!.sheet_data.rgpv_assessment;
                const isSem5Pua = rgpv.ad501 !== undefined || rgpv.ad502 !== undefined || rgpv.ad503 !== undefined || rgpv.ad504 !== undefined;
                const puaSubjects = isSem5Pua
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
                  <div className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/40 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                        <FileSpreadsheet size={14} className="text-indigo-600" />
                        RGPV Pre-University Assessment Test Marks
                      </span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                        rgpv.status?.toLowerCase() === 'cleared'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border-rose-200'
                      }`}>
                        {rgpv.status || 'Not Cleared'}
                      </span>
                    </div>
                    <div className={`grid ${isSem5Pua ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'} gap-2 text-center text-xs`}>
                      {puaSubjects.map((item) => (
                        <div key={item.code} className="bg-white border border-indigo-100 rounded-lg p-2">
                          <div className="text-[10px] font-semibold text-slate-500">{item.code}</div>
                          <div className="text-sm font-bold text-slate-900 mt-0.5">{item.val ?? '—'}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* SECONDARY TG CLEARANCES: PROJECT GUIDE APPROVAL */}
              <div className="text-xs">
                {/* Project & Guide Approval */}
                <div className="flex items-center justify-between p-3 rounded-xl border bg-slate-50 border-slate-200">
                  <div className="flex items-center gap-2.5">
                    <div className={`p-1.5 rounded-lg ${data.tg_record?.project_verified === true ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-500'}`}>
                      <BookOpen size={16} />
                    </div>
                    <div>
                      <div className="font-bold text-slate-800">Project & Guide Approval</div>
                      <div className="text-[10px] text-slate-500">Project synopsis, presentation and guide sign-off</div>
                    </div>
                  </div>
                  {data.tg_record?.project_verified === true ? (
                    <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                      ✓ Approved
                    </span>
                  ) : (
                    <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                      Guide Approval Pending
                    </span>
                  )}
                </div>
              </div>

              {/* TG Remarks if any */}
              {data.tg_record?.tg_remarks && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs">
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">Teacher Guardian (TG) Remarks</div>
                  <div className="text-slate-800 mt-1 font-medium">{data.tg_record.tg_remarks}</div>
                </div>
              )}
            </div>
          </div>

          {/* ----------------- SECTION C: WORKFLOW HISTORY ----------------- */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-2.5">
            <h2 className="text-sm font-bold text-slate-900">Clearance Action Ledger & Audit History</h2>
            {data.approval_actions.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">No workflow actions recorded yet.</p>
            ) : (
              <div className="space-y-1.5">
                {data.approval_actions.map((a) => (
                  <div key={a.id} className="border border-slate-200 rounded-lg p-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-800">{a.action}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600">{a.record_type}</span>
                      <span className="text-[10px] font-semibold bg-slate-100 border border-slate-200 text-slate-600 rounded px-1.5 py-0.5">
                        {a.actor_role}
                      </span>
                      {a.actor_name && <span className="text-slate-500 text-[11px]">by {a.actor_name}</span>}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {fmtDate(a.created_at)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default StudentDashboard;
