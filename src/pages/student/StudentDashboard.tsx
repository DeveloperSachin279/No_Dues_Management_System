import React, { useCallback, useEffect, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  Beaker,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import { usePwaInstall } from '../../utils/pwa';
import { formatInr, resolveRemainingFee } from '../../utils/format';

/* Student portal — self-scoped read model from GET /api/student/overview.
 * Supports both 7th Sem (direct sheet-based evaluation + TG + HOD) and 5th Sem
 * (subject faculty + TG + HOD) cleanly across Desktop and Mobile App Shortcut views. */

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
  display_stage?: string;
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
  sem7_tg_cleared?: boolean;
  sem7_assignments_completed?: number;
  sem7_assignments_required?: number;
  sem7_labs_completed?: number;
  sem7_labs_required?: number;
  sem7_additional_completed?: number;
  sem7_additional_required?: number;
  sem7_missing_reasons?: string[];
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
    semester_number?: number | null;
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
      internship_status?: string | null;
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
    is_sem7?: boolean;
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
    min_attendance_pct?: number;
    overall_status: string;
    next_action: string;
  };
}

const STAGE_META: Record<string, string> = {
  NOT_STARTED: 'bg-slate-100 text-slate-600 border-slate-200',
  PENDING_VERIFICATION: 'bg-amber-50 text-amber-700 border-amber-200',
  VERIFIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  RETURNED_FOR_CORRECTION: 'bg-rose-50 text-rose-700 border-rose-200',
  FORWARDED: 'bg-blue-50 text-blue-700 border-blue-200',
  BLOCKED: 'bg-rose-100 text-rose-800 border-rose-300',
  DATA_PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  DATA_AVAILABLE: 'bg-sky-50 text-sky-700 border-sky-200',
  ELIGIBLE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  NOT_ELIGIBLE: 'bg-rose-50 text-rose-700 border-rose-200',
  SUBMITTED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  FORM_FORWARDED: 'bg-blue-50 text-blue-700 border-blue-200',
  CERTIFICATE_ISSUED: 'bg-emerald-50 text-emerald-800 border-emerald-300',
};

function StageBadge({ stage, label }: { stage: string; label?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border font-semibold px-2.5 py-0.5 text-[10px] whitespace-nowrap ${
        STAGE_META[stage] ?? STAGE_META.NOT_STARTED
      }`}
    >
      {label ?? stage.replace(/_/g, ' ')}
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

const StatTile: React.FC<{ label: string; value: React.ReactNode; sub?: string; tone?: string }> = ({
  label,
  value,
  sub,
  tone,
}) => (
  <div className="bg-white border border-slate-200/90 rounded-xl px-3.5 py-3 shadow-2xs">
    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">{label}</div>
    <div className={`text-base sm:text-lg font-extrabold leading-tight mt-1 ${tone ?? 'text-slate-900'}`}>{value}</div>
    {sub && <div className="text-[10px] text-slate-500 mt-0.5 truncate">{sub}</div>}
  </div>
);

export const StudentDashboard: React.FC = () => {
  const outletCtx = useOutletContext<{ openPasswordModal?: () => void } | null>();
  const [searchParams] = useSearchParams();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedSubject, setExpandedSubject] = useState<string | null>(() => searchParams.get('subjectCode'));
  const [showMobileTipModal, setShowMobileTipModal] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const { canNativeInstall, isInstalled, isIos, triggerInstall } = usePwaInstall();

  const load = useCallback(async (forceRefresh = false, silent = false) => {
    if (!silent) setLoading(true);
    if (!silent) setError(null);
    try {
      const suffix = forceRefresh ? '?refresh=1' : '';
      setData(await api.get<OverviewResponse>(`/api/student/overview${suffix}`));
    } catch (err: any) {
      if (!silent) setError(err?.message || 'Could not load your clearance data.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void load(false, true);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void load(false, true);
      }
    }, 30_000);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.clearInterval(timer);
    };
  }, [load]);

  const handleInstallApp = async () => {
    const res = await triggerInstall();
    if (res === 'manual') {
      setShowMobileTipModal(true);
    }
  };

  const s = data?.summary;
  const isSem7 = Number(data?.student?.semester_number) === 7 || Boolean(s?.is_sem7);

  const totalSubjects = s?.subjects_total ?? 0;
  const clearedSubjects = s?.subjects_cleared ?? 0;
  const allSubjectsCleared = totalSubjects > 0 && clearedSubjects >= totalSubjects;

  const tgStage = s?.tg_stage ?? 'NOT_STARTED';
  const isTgVerified = ['VERIFIED', 'FORWARDED'].includes(tgStage);
  const isTgForwarded = tgStage === 'FORWARDED';
  const isTgReturned = tgStage === 'RETURNED_FOR_CORRECTION';
  const isTgBlocked = tgStage === 'BLOCKED';

  const hodStage = s?.hod_stage ?? 'PENDING';
  const isHodApproved = ['APPROVED', 'FORM_FORWARDED', 'CERTIFICATE_ISSUED'].includes(hodStage);
  const isHodRejected = hodStage === 'REJECTED';
  const isHodReturned = hodStage === 'RETURNED_FOR_CORRECTION';

  const showInternship = Boolean(
    data &&
      (isSem7 ||
        /7/.test(data.student.semester_name || '') ||
        data.tg_record?.sheet_data?.source === '7th_sem_tg_sheet' ||
        data.tg_record?.sheet_data?.internship_status)
  );
  const internshipVal = data?.tg_record?.sheet_data?.internship_status?.trim() || '';

  return (
    <div className="space-y-4">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">My No-Dues Clearance</h1>
          <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {data ? (
              <>
                <span className="font-bold text-slate-800">{data.student.full_name}</span>
                <span>·</span>
                <span className="font-mono text-[11px]">{data.student.enrollment_number}</span>
                <span>·</span>
                <span>{data.student.semester_name}</span>
                <span>·</span>
                <span>Sec {data.student.section_name}</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 font-semibold text-[11px]">
                  TG: {data.student.tg_name || data.tg_record?.tg_name || 'Not Assigned'}
                </span>
              </>
            ) : (
              'Loading your clearance record…'
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            title="Automatically syncs clearance status every 30s and when opening the app"
            className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 px-2.5 py-1 text-[11px] font-bold"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Live
          </span>
          {outletCtx?.openPasswordModal && (
            <button
              type="button"
              onClick={outletCtx.openPasswordModal}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-800 border border-blue-200 bg-blue-50/70 hover:bg-blue-100/70 rounded-lg px-2.5 sm:px-3 py-1.5 shadow-2xs"
              title="Change your portal password"
            >
              <KeyRound size={13} />
              <span className="hidden sm:inline">Change Password</span>
              <span className="sm:hidden">Password</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void load(true)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 border border-slate-200 bg-white hover:bg-slate-50 rounded-lg px-3 py-1.5 shadow-2xs"
          >
            {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Refresh
          </button>
        </div>
      </div>

      {/* Mobile App Shortcut Banner (Only shown on small screens when not installed as standalone) */}
      {!isInstalled && !bannerDismissed && (
        <div className="sm:hidden bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
              <Smartphone size={16} />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-bold leading-tight">Save as Mobile App</div>
              <div className="text-[10px] text-blue-100 truncate">Add shortcut to home screen for 1-tap access</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleInstallApp()}
              className="bg-white text-blue-700 font-extrabold text-[11px] px-2.5 py-1 rounded-lg shadow-2xs"
            >
              {canNativeInstall ? '+ Install' : '+ Add'}
            </button>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              aria-label="Dismiss"
              className="text-blue-200 hover:text-white p-0.5"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {error}
          <button type="button" className="ml-auto text-rose-500 font-semibold" onClick={() => setError(null)}>
            Dismiss
          </button>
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
          {/* ----------------- CLEARANCE WORKFLOW + LIVE STATUS ----------------- */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                <ShieldCheck size={15} className="text-blue-600" />
                Clearance Workflow
              </span>
              <span
                className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                  s?.overall_status === 'CLEARED'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : s?.overall_status === 'REJECTED' || s?.overall_status === 'BLOCKED' || s?.overall_status === 'RETURNED_FOR_CORRECTION'
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : 'bg-blue-50 text-blue-700 border-blue-200'
                }`}
              >
                {s?.next_action}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {/* Step 1: My Subjects */}
              <div
                className={`p-3 rounded-xl border transition-all ${
                  allSubjectsCleared
                    ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
                    : 'bg-blue-50/50 border-blue-200 text-blue-950'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider opacity-80">
                    {isSem7 ? 'Step 1 · My Subjects' : 'Step 1 · Faculty Clearance'}
                  </span>
                  {allSubjectsCleared ? <CheckCircle2 size={14} className="text-emerald-600" /> : <Clock size={14} className="text-blue-600" />}
                </div>
                <div className="text-sm font-extrabold mt-1">
                  {allSubjectsCleared ? 'All Subjects Cleared ✓' : `${clearedSubjects} / ${totalSubjects} Subjects Cleared`}
                </div>
                <div className="text-[11px] opacity-80 mt-0.5">
                  {isSem7
                    ? allSubjectsCleared
                      ? 'All subject assessments & Major Project complete'
                      : 'Assignments (5/5), Labs (10/10), Add. Assess (5/5) & AD706'
                    : allSubjectsCleared
                    ? 'Verified by all subject faculties'
                    : 'Pending verification by remaining faculties'}
                </div>
              </div>

              {/* Step 2: TG Verification */}
              <div
                className={`p-3 rounded-xl border transition-all ${
                  isTgForwarded
                    ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
                    : isTgReturned || isTgBlocked
                    ? 'bg-rose-50/70 border-rose-300 text-rose-950'
                    : isTgVerified || allSubjectsCleared
                    ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                    : 'bg-slate-50 border-slate-200 text-slate-500'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider opacity-80">Step 2 · TG Verification</span>
                  {isTgForwarded ? (
                    <CheckCircle2 size={14} className="text-emerald-600" />
                  ) : isTgReturned || isTgBlocked ? (
                    <XCircle size={14} className="text-rose-600" />
                  ) : (
                    <Clock size={14} className="text-amber-600" />
                  )}
                </div>
                <div className="text-sm font-extrabold mt-1">
                  {isTgForwarded
                    ? 'Verified & Sent to HOD ✓'
                    : isTgReturned
                    ? 'Returned by TG'
                    : isTgBlocked
                    ? 'Blocked by TG'
                    : isTgVerified
                    ? 'TG Verified (Await Forward)'
                    : allSubjectsCleared
                    ? 'Ready for TG Review'
                    : 'Awaiting Subjects'}
                </div>
                <div className="text-[11px] opacity-80 mt-0.5">
                  {isTgForwarded ? 'Submitted to HOD for final approval' : 'Attendance, Fee Nil, PUA & No Dues Form'}
                </div>
              </div>

              {/* Step 3: HOD Approval */}
              <div
                className={`p-3 rounded-xl border transition-all ${
                  isHodApproved
                    ? 'bg-emerald-50/80 border-emerald-300 text-emerald-950'
                    : isHodRejected || isHodReturned
                    ? 'bg-rose-50/70 border-rose-300 text-rose-950'
                    : isTgForwarded
                    ? 'bg-amber-50/70 border-amber-300 text-amber-950'
                    : 'bg-slate-50 border-slate-200 text-slate-500'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider opacity-80">Step 3 · HOD Decision</span>
                  {isHodApproved ? (
                    <Award size={14} className="text-emerald-600" />
                  ) : isHodRejected || isHodReturned ? (
                    <XCircle size={14} className="text-rose-600" />
                  ) : (
                    <Clock size={14} className={isTgForwarded ? 'text-amber-600' : 'text-slate-400'} />
                  )}
                </div>
                <div className="text-sm font-extrabold mt-1">
                  {isHodApproved
                    ? 'HOD Approved ✓'
                    : isHodRejected
                    ? 'HOD Rejected'
                    : isHodReturned
                    ? 'Returned to TG'
                    : isTgForwarded
                    ? 'HOD Approval Pending'
                    : 'Pending Previous Steps'}
                </div>
                <div className="text-[11px] opacity-80 mt-0.5">
                  {isHodApproved
                    ? 'Final departmental clearance completed'
                    : isTgForwarded
                    ? 'Forwarded by TG — awaiting HOD sign-off'
                    : 'Unlocks after TG forwards your case'}
                </div>
              </div>
            </div>
          </div>

          {/* ----------------- 6 SINGLE-SOURCE STATUS TILES ----------------- */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <StatTile
              label="Subjects"
              value={`${clearedSubjects} / ${totalSubjects}`}
              sub={allSubjectsCleared ? 'All Cleared' : `${totalSubjects - clearedSubjects} Pending`}
              tone={allSubjectsCleared ? 'text-emerald-700' : 'text-blue-700'}
            />
            <StatTile
              label="Total Attendance"
              value={
                data.tg_record?.erp_attendance_present !== null && data.tg_record?.erp_attendance_present !== undefined
                  ? `${data.tg_record.erp_attendance_present}${data.tg_record.erp_attendance_total ? ` / ${data.tg_record.erp_attendance_total}` : ''}`
                  : s?.effective_erp_pct === null || s?.effective_erp_pct === undefined
                  ? '—'
                  : `${s.effective_erp_pct}%`
              }
              sub={
                s?.effective_erp_pct !== null && s?.effective_erp_pct !== undefined
                  ? `${s.effective_erp_pct}% ERP · Req ≥${s?.min_attendance_pct ?? 75}%`
                  : `Min ${s?.min_attendance_pct ?? 75}% required`
              }
              tone={
                (s?.effective_erp_pct ?? 100) < (s?.min_attendance_pct ?? 75) && s?.effective_erp_pct !== null
                  ? 'text-amber-700'
                  : 'text-slate-900'
              }
            />
            {(() => {
              const remainingFee = resolveRemainingFee(
                s?.fees_cleared,
                s?.total_dues,
                data.tg_record?.sheet_data?.fee_raw
              );
              return (
                <StatTile
                  label="Fees"
                  value={
                    s?.fees_cleared === true
                      ? 'Nil ✓'
                      : s?.fees_cleared === false
                      ? (remainingFee > 0 ? `₹${formatInr(remainingFee)}` : 'Due')
                      : 'Pending'
                  }
                  sub={
                    remainingFee > 0
                      ? `₹${inr(remainingFee)} Remaining`
                      : s?.fees_cleared === true
                      ? '₹0 Dues'
                      : 'Awaiting update'
                  }
                  tone={s?.fees_cleared === true ? 'text-emerald-700' : s?.fees_cleared === false ? 'text-rose-700' : 'text-amber-700'}
                />
              );
            })()}
            {isSem7 || data.tg_record?.form_submitted !== null ? (
              <StatTile
                label="No Dues Form"
                value={data.tg_record?.form_submitted === true ? 'Yes ✓' : data.tg_record?.form_submitted === false ? 'No' : 'Pending'}
                sub={data.tg_record?.form_submitted === true ? 'Submitted' : 'Physical Form'}
                tone={
                  data.tg_record?.form_submitted === true
                    ? 'text-emerald-700'
                    : data.tg_record?.form_submitted === false
                    ? 'text-rose-700'
                    : 'text-amber-700'
                }
              />
            ) : (
              <StatTile
                label="Total Dues"
                value={`₹ ${inr(s?.total_dues ?? 0)}`}
                sub={(s?.total_dues ?? 0) === 0 ? 'Clean Record' : 'Outstanding'}
                tone={(s?.total_dues ?? 0) > 0 ? 'text-rose-700' : 'text-emerald-700'}
              />
            )}
            <StatTile
              label="TG Stage"
              value={isTgForwarded ? 'Verified' : tgStage.replace(/_/g, ' ')}
              sub={isTgForwarded ? 'Forwarded to HOD' : 'TG Review'}
              tone={isTgForwarded ? 'text-emerald-700' : isTgReturned || isTgBlocked ? 'text-rose-700' : 'text-slate-800'}
            />
            <StatTile
              label="HOD Stage"
              value={isHodApproved ? 'Approved ✓' : isTgForwarded && !isHodRejected && !isHodReturned ? 'Approval Pending' : hodStage.replace(/_/g, ' ')}
              sub={isHodApproved ? 'Completed' : isTgForwarded ? 'With HOD' : 'Pending TG'}
              tone={isHodApproved ? 'text-emerald-700' : isHodRejected || isHodReturned ? 'text-rose-700' : isTgForwarded ? 'text-amber-700' : 'text-slate-800'}
            />
          </div>

          {/* ----------------- MY SUBJECTS (OVERVIEW + EXPANDABLE FULL MARKS BREAKDOWN) ----------------- */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                  <GraduationCap size={16} className="text-blue-600" />
                  My Subjects &amp; Assessments
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Tap any subject to inspect full MST I &amp; II, Assignment (A1–A5), Lab (1–10) &amp; Additional Assessment (Units 1–5) marks
                </p>
              </div>
              <span className="text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-1">
                {clearedSubjects} of {totalSubjects} Cleared
              </span>
            </div>

            <div className="divide-y divide-slate-200">
              {data.subjects.map((sub) => {
                const sheet = sub.sheet_data;
                const isExpanded = expandedSubject === sub.subject_code;
                const isCompactProj = Boolean(sheet?.is_major_project || sub.subject_code === 'AD706' || sub.subject_code === 'AD506');

                const mst1Score = sheet?.mst_1?.total_28 ?? null;
                const mst2Score = sheet?.mst_2?.total_42 ?? null;
                const hasMst = !isCompactProj && (sheet?.has_mst ?? true);
                const hasAssignments =
                  !isCompactProj && (sheet?.has_assignments ?? (Array.isArray(sheet?.assignments) ? sheet.assignments.length > 0 : true));
                const hasLabs =
                  !isCompactProj && (sheet?.has_labs ?? (Array.isArray(sheet?.lab_records) ? sheet.lab_records.length > 0 : sub.subject_code !== 'AD504'));
                const hasViva = !isCompactProj && (sheet?.has_viva ?? !['AD504', 'AD506'].includes(sub.subject_code));
                const hasUnits =
                  !isCompactProj && (sheet?.has_units ?? (Array.isArray(sheet?.additional_assessment?.units) ? sheet.additional_assessment.units.length > 0 : isSem7));

                const assignCompleted = sub.sem7_assignments_completed ?? sheet?.assignments_completed ?? sub.assignments_completed ?? 0;
                const assignReq = sub.sem7_assignments_required ?? 5;
                const labCompleted = sub.sem7_labs_completed ?? sheet?.lab_completed ?? 0;
                const labReq = sub.sem7_labs_required ?? 10;
                const addCompleted =
                  sub.sem7_additional_completed ??
                  (Array.isArray(sheet?.additional_assessment?.units)
                    ? sheet.additional_assessment.units.filter((u: any) => u?.marks !== null && u?.marks !== undefined && Number(u.marks) > 0).length
                    : 0);
                const addReq = sub.sem7_additional_required ?? 5;

                const isSem7SubReady = isSem7 && (tgStage === 'FORWARDED' || sub.sem7_tg_cleared === true);
                const assignmentSum = sheet?.assignments?.reduce((acc: number, a: any) => acc + (Number(a.marks) || 0), 0) ?? 0;
                const labSum = sheet?.lab_records?.reduce((acc: number, l: any) => acc + (Number(l.marks) || 0), 0) ?? 0;
                const unitSum = sheet?.additional_assessment?.units?.reduce((acc: number, u: any) => acc + (Number(u.marks) || 0), 0) ?? 0;

                const projAtt = String(sheet?.attendance_pa || sheet?.section || '').trim();
                const projSubmitted = Boolean(sheet?.final_submit && String(sheet.final_submit).trim());

                return (
                  <div key={sub.subject_code} className="transition-colors">
                    {/* Summary Row */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setExpandedSubject(isExpanded ? null : sub.subject_code)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setExpandedSubject(isExpanded ? null : sub.subject_code);
                        }
                      }}
                      className={`px-4 sm:px-5 py-3.5 cursor-pointer transition-colors ${
                        isExpanded ? 'bg-slate-50 border-b border-slate-200' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="min-w-[180px] flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-extrabold text-sm text-slate-900">{sub.subject_code}</span>
                            <span className="text-slate-300">·</span>
                            <span className="text-xs font-semibold text-slate-700">{sub.subject_name}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Faculty: <strong className="text-slate-700">{sub.faculty_names ?? 'Assigned Teacher'}</strong> · {sub.credits} Cr
                          </div>
                        </div>

                        {/* Desktop Metrics Row */}
                        <div className="flex items-center gap-3 sm:gap-5 text-xs">
                          {isCompactProj ? (
                            <div className="hidden sm:flex items-center gap-4 text-center">
                              <div>
                                <div className="text-[10px] text-slate-400 font-semibold">Att. (P/A)</div>
                                <div className={`font-extrabold ${projAtt === 'P' ? 'text-emerald-700' : projAtt === 'A' ? 'text-rose-600' : 'text-slate-600'}`}>
                                  {projAtt || 'Pending'}
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] text-slate-400 font-semibold">Final Submit</div>
                                <div className={`font-extrabold ${projSubmitted ? 'text-emerald-700' : 'text-amber-700'}`}>
                                  {sheet?.final_submit || 'Pending'}
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="hidden md:flex items-center gap-4 lg:gap-5 text-center">
                              {hasMst && (
                                <>
                                  <div className="min-w-[52px]">
                                    <div className="text-[10px] text-slate-400 font-semibold">MST I</div>
                                    <div className="font-extrabold text-indigo-700">{mst1Score !== null ? `${mst1Score}/28` : '—'}</div>
                                  </div>
                                  <div className="min-w-[52px]">
                                    <div className="text-[10px] text-slate-400 font-semibold">MST II</div>
                                    <div className="font-extrabold text-indigo-700">{mst2Score !== null ? `${mst2Score}/42` : '—'}</div>
                                  </div>
                                </>
                              )}
                              {hasAssignments && (
                                <div className="min-w-[58px]">
                                  <div className="text-[10px] text-slate-400 font-semibold">Assign.</div>
                                  <div className={`font-extrabold ${assignCompleted >= assignReq ? 'text-emerald-700' : 'text-slate-700'}`}>
                                    {assignCompleted}/{assignReq}
                                  </div>
                                </div>
                              )}
                              {hasLabs && (
                                <div className="min-w-[52px]">
                                  <div className="text-[10px] text-slate-400 font-semibold">Labs</div>
                                  <div className={`font-extrabold ${labCompleted >= labReq ? 'text-emerald-700' : 'text-blue-700'}`}>
                                    {labCompleted}/{labReq}
                                  </div>
                                </div>
                              )}
                              {hasUnits && (
                                <div className="min-w-[66px]">
                                  <div className="text-[10px] text-slate-400 font-semibold">Add. Assess</div>
                                  <div className={`font-extrabold ${addCompleted >= addReq ? 'text-emerald-700' : 'text-amber-700'}`}>
                                    {addCompleted}/{addReq}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Stage / Cleared Badge */}
                          <div className="flex items-center gap-1.5">
                            {isSem7 ? (
                              isCompactProj ? (
                                <StageBadge
                                  stage={isSem7SubReady ? 'SUBMITTED' : 'PENDING'}
                                  label={isSem7SubReady ? 'Submit ✓' : 'Pending'}
                                />
                              ) : (
                                <StageBadge
                                  stage={isSem7SubReady ? 'ELIGIBLE' : 'PENDING'}
                                  label={isSem7SubReady ? 'Cleared ✓' : 'Pending'}
                                />
                              )
                            ) : (
                              <StageBadge stage={sub.faculty_stage} />
                            )}
                            <span className="text-slate-400 p-0.5">
                              {isExpanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Compact Mobile Overview Chips (Visible < md) */}
                      {!isCompactProj ? (
                        <div className="grid grid-cols-5 gap-1.5 mt-2.5 md:hidden text-center">
                          <div className="bg-slate-50 border border-slate-200 rounded-lg py-1 px-1">
                            <div className="text-[8px] font-bold uppercase text-slate-400">MST I</div>
                            <div className="text-[11px] font-extrabold text-indigo-700">{mst1Score !== null ? `${mst1Score}/28` : '—'}</div>
                          </div>
                          <div className="bg-slate-50 border border-slate-200 rounded-lg py-1 px-1">
                            <div className="text-[8px] font-bold uppercase text-slate-400">MST II</div>
                            <div className="text-[11px] font-extrabold text-indigo-700">{mst2Score !== null ? `${mst2Score}/42` : '—'}</div>
                          </div>
                          <div className={`rounded-lg py-1 px-1 border ${assignCompleted >= assignReq ? 'bg-emerald-50 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
                            <div className="text-[8px] font-bold uppercase text-slate-500">Assign</div>
                            <div className={`text-[11px] font-extrabold ${assignCompleted >= assignReq ? 'text-emerald-700' : 'text-slate-800'}`}>
                              {assignCompleted}/{assignReq}
                            </div>
                          </div>
                          <div className={`rounded-lg py-1 px-1 border ${labCompleted >= labReq ? 'bg-emerald-50 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
                            <div className="text-[8px] font-bold uppercase text-slate-500">Labs</div>
                            <div className={`text-[11px] font-extrabold ${labCompleted >= labReq ? 'text-emerald-700' : 'text-blue-700'}`}>
                              {labCompleted}/{labReq}
                            </div>
                          </div>
                          <div className={`rounded-lg py-1 px-1 border ${addCompleted >= addReq ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50/70 border-amber-200'}`}>
                            <div className="text-[8px] font-bold uppercase text-slate-500">Addit.</div>
                            <div className={`text-[11px] font-extrabold ${addCompleted >= addReq ? 'text-emerald-700' : 'text-amber-700'}`}>
                              {addCompleted}/{addReq}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-3 mt-1.5 sm:hidden text-[11px] text-slate-600">
                          <span>Att. (P/A): <strong className={projAtt === 'P' ? 'text-emerald-700' : 'text-slate-800'}>{projAtt || 'Pending'}</strong></span>
                          <span>·</span>
                          <span>Final Submit: <strong className={projSubmitted ? 'text-emerald-700' : 'text-amber-700'}>{sheet?.final_submit || 'Pending'}</strong></span>
                        </div>
                      )}
                    </div>

                    {/* Faculty Correction Remarks (if returned) */}
                    {sub.faculty_stage === 'RETURNED_FOR_CORRECTION' && sub.remarks && (
                      <div className="mx-4 my-2.5 bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800 flex items-start gap-2">
                        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-rose-600" />
                        <div>
                          <strong>Faculty Correction Request:</strong> {sub.remarks}
                        </div>
                      </div>
                    )}

                    {/* Expanded 1:1 Detailed Marks Breakdown */}
                    {isExpanded && (
                      <div className="px-4 sm:px-5 py-3.5 bg-slate-50/80 space-y-3">
                        {isCompactProj ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                            <div className="flex items-center justify-between bg-white border border-slate-200 rounded-xl p-3">
                              <div>
                                <span className="text-[10px] uppercase tracking-wider text-slate-500 font-bold block">Attendance (P / A)</span>
                                <span className="text-sm font-extrabold text-slate-900 mt-0.5 block">
                                  {projAtt === 'P' ? 'P (Present)' : projAtt === 'A' ? 'A (Absent)' : projAtt || 'Not Marked'}
                                </span>
                              </div>
                              <StageBadge stage={projAtt === 'P' ? 'ELIGIBLE' : projAtt === 'A' ? 'NOT_ELIGIBLE' : 'PENDING'} label={projAtt || '—'} />
                            </div>
                            <div className="flex items-center justify-between bg-white border border-slate-200 rounded-xl p-3">
                              <div>
                                <span className="text-[10px] uppercase tracking-wider text-slate-500 font-bold block">Final Submit Status</span>
                                <span className="text-sm font-extrabold text-slate-900 mt-0.5 block">
                                  {sheet?.final_submit || 'Pending Submission'}
                                </span>
                              </div>
                              <StageBadge stage={projSubmitted ? 'SUBMITTED' : 'PENDING'} label={projSubmitted ? '✓ Recorded' : 'Pending'} />
                            </div>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                            {/* CARD 1: MST Marks */}
                            {hasMst && (
                              <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                                <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                                    <GraduationCap size={14} className="text-blue-600" /> MST Marks (MST I /28 &amp; MST II /42)
                                  </span>
                                  <span className="text-[10px] font-semibold bg-slate-100 text-slate-600 px-2 py-0.5 rounded">Exam Record</span>
                                </div>
                                <div className="grid grid-cols-2 gap-2 text-xs">
                                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 flex items-center justify-between">
                                    <div>
                                      <div className="text-[10px] font-bold text-slate-500">MST I</div>
                                      <div className="text-sm font-extrabold text-slate-900 mt-0.5">
                                        {mst1Score ?? '—'} <span className="text-[11px] font-normal text-slate-500">/ 28</span>
                                      </div>
                                    </div>
                                    <StageBadge
                                      stage={sheet?.mst_1?.present === 'P' ? 'ELIGIBLE' : sheet?.mst_1?.present === 'A' ? 'NOT_ELIGIBLE' : 'PENDING'}
                                      label={sheet?.mst_1?.present === 'P' ? 'Present' : sheet?.mst_1?.present === 'A' ? 'Absent' : 'Pending'}
                                    />
                                  </div>
                                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 flex items-center justify-between">
                                    <div>
                                      <div className="text-[10px] font-bold text-slate-500">MST II</div>
                                      <div className="text-sm font-extrabold text-slate-900 mt-0.5">
                                        {mst2Score ?? '—'} <span className="text-[11px] font-normal text-slate-500">/ 42</span>
                                      </div>
                                    </div>
                                    <StageBadge
                                      stage={sheet?.mst_2?.present === 'P' ? 'ELIGIBLE' : sheet?.mst_2?.present === 'A' ? 'NOT_ELIGIBLE' : 'PENDING'}
                                      label={sheet?.mst_2?.present === 'P' ? 'Present' : sheet?.mst_2?.present === 'A' ? 'Absent' : 'Pending'}
                                    />
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* CARD 2: Assignments A1 - A5 */}
                            {hasAssignments && (
                              <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                                <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                                    <BookOpen size={14} className="text-emerald-600" /> Assignments (A1 – A5)
                                  </span>
                                  <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                                    Total {assignmentSum}/100 · Scaled {sheet?.assignments_total ?? Math.round(assignmentSum / 20)}/5
                                  </span>
                                </div>
                                <div className="grid grid-cols-5 gap-1.5 text-center text-xs">
                                  {(sheet?.assignments && sheet.assignments.length === 5
                                    ? sheet.assignments
                                    : [1, 2, 3, 4, 5].map((i) => ({ name: `A${i}`, marks: null, max: 20 }))
                                  ).map((asg) => {
                                    const hasMark = asg.marks !== null && asg.marks !== undefined;
                                    return (
                                      <div
                                        key={asg.name}
                                        className={`p-2 rounded-lg border ${
                                          hasMark && asg.marks! > 0
                                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-bold'
                                            : 'bg-slate-50 border-slate-200 text-slate-400'
                                        }`}
                                      >
                                        <div className="text-[9px] font-bold">{asg.name}</div>
                                        <div className="text-xs font-extrabold mt-0.5">{hasMark ? asg.marks : '—'}</div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* CARD 3: Lab Records 1 - 10 */}
                            {hasLabs && (
                              <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 lg:col-span-2">
                                <div className="flex flex-wrap items-center justify-between gap-1 border-b border-slate-100 pb-1.5">
                                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                                    <Beaker size={14} className="text-blue-600" /> Lab Record (Experiments 1 – 10)
                                  </span>
                                  <span className="text-[10px] font-bold text-blue-800 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                                    Total {labSum}/100 · {labCompleted}/{labReq} Complete
                                  </span>
                                </div>
                                <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5 text-center text-xs">
                                  {(sheet?.lab_records && sheet.lab_records.length === 10
                                    ? sheet.lab_records
                                    : Array.from({ length: 10 }, (_, i) => ({ name: `Lab_${i + 1}`, marks: null, max: 10 }))
                                  ).map((lab, i) => {
                                    const hasMark = lab.marks !== null && lab.marks !== undefined;
                                    return (
                                      <div
                                        key={lab.name}
                                        className={`p-2 rounded-lg border ${
                                          hasMark && lab.marks! > 0
                                            ? 'bg-blue-50/70 border-blue-200 text-blue-900 font-bold'
                                            : 'bg-slate-50 border-slate-200 text-slate-400'
                                        }`}
                                      >
                                        <div className="text-[9px] font-semibold text-slate-500">L{i + 1}</div>
                                        <div className="text-xs font-extrabold mt-0.5">{hasMark ? lab.marks : '—'}</div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* CARD 4: Additional Unit Assessment & Internal Viva */}
                            {(hasViva || hasUnits) && (
                              <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 lg:col-span-2">
                                <div className="flex flex-wrap items-center justify-between gap-1 border-b border-slate-100 pb-1.5">
                                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                                    <FileText size={14} className="text-indigo-600" />
                                    Additional Assessment (Units 1 – 5){hasViva ? ' & Internal Viva' : ''}
                                  </span>
                                  <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
                                    {hasViva ? `Viva: ${sheet?.internal_viva ?? '—'}/10 · ` : ''}
                                    {hasUnits ? `Units: ${unitSum}/50 (${addCompleted}/${addReq} Complete)` : ''}
                                  </span>
                                </div>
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
                                          className={`p-2 rounded-lg border ${
                                            hasMark && u.marks! > 0
                                              ? 'bg-indigo-50/70 border-indigo-200 text-indigo-900 font-bold'
                                              : 'bg-slate-50 border-slate-200 text-slate-400'
                                          }`}
                                        >
                                          <div className="text-[9px] font-semibold text-slate-500">{u.name}</div>
                                          <div className="text-xs font-extrabold mt-0.5">{hasMark ? u.marks : '—'}</div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Internship Status Row */}
              {showInternship && (
                <div className="px-4 sm:px-5 py-3.5 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-extrabold text-sm text-slate-900">Internship Status</span>
                    <span className="text-xs text-slate-500 ml-2">· Department Internship Sheet</span>
                  </div>
                  <span
                    className={`inline-flex items-center rounded-full border font-bold px-3 py-0.5 text-[11px] ${
                      internshipVal
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {internshipVal || 'Pending'}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* ----------------- COMPACT BOTTOM ROW: RGPV/PUT + REMARKS/ACTIVITY ----------------- */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* RGPV / PUT Marks or Project Approval */}
            {data.tg_record?.sheet_data?.rgpv_assessment ? (
              (() => {
                const rgpv = data.tg_record!.sheet_data!.rgpv_assessment!;
                const isSem5Pua =
                  rgpv.ad501 !== undefined ||
                  rgpv.ad502 !== undefined ||
                  rgpv.ad503 !== undefined ||
                  rgpv.ad504 !== undefined;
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
                const isCleared = rgpv.status?.toLowerCase() === 'cleared' || data.tg_record?.pua_cleared === true;
                return (
                  <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                        <FileSpreadsheet size={14} className="text-indigo-600" />
                        RGPV / Pre-University Test (PUT)
                      </span>
                      <StageBadge stage={isCleared ? 'ELIGIBLE' : 'PENDING'} label={rgpv.status || (isCleared ? 'Cleared ✓' : 'Pending')} />
                    </div>
                    <div className={`grid ${isSem5Pua ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'} gap-2 text-center`}>
                      {puaSubjects.map((item) => (
                        <div key={item.code} className="bg-slate-50 border border-slate-200 rounded-lg p-2">
                          <div className="text-[10px] font-bold text-slate-500">{item.code}</div>
                          <div className="text-sm font-extrabold text-slate-900 mt-0.5">{item.val ?? '—'}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs flex items-center justify-between">
                <div>
                  <div className="text-xs font-extrabold text-slate-800">Project &amp; Guide Approval</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">TG project synopsis &amp; guide verification</div>
                </div>
                <StageBadge
                  stage={data.tg_record?.project_verified === true ? 'APPROVED' : 'PENDING'}
                  label={data.tg_record?.project_verified === true ? 'Verified ✓' : 'Pending'}
                />
              </div>
            )}

            {/* TG / HOD Remarks & Recent Activity */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-2.5">
              <div className="text-xs font-extrabold text-slate-800">TG / HOD Remarks &amp; Recent Activity</div>
              {(data.tg_record?.tg_remarks || data.hod_approval?.remarks) && (
                <div className="bg-amber-50/70 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-950 space-y-1">
                  {data.tg_record?.tg_remarks && (
                    <div>
                      <strong>TG Remark:</strong> {data.tg_record.tg_remarks}
                    </div>
                  )}
                  {data.hod_approval?.remarks && (
                    <div>
                      <strong>HOD Remark:</strong> {data.hod_approval.remarks}
                    </div>
                  )}
                </div>
              )}
              {data.approval_actions.length === 0 ? (
                <p className="text-xs text-slate-400">No approval activity recorded yet — status updates appear live here.</p>
              ) : (
                <div className="space-y-1.5">
                  {data.approval_actions.slice(0, 5).map((a) => (
                    <div key={a.id} className="flex items-center justify-between gap-2 text-xs border-b border-slate-100 last:border-b-0 pb-1.5 last:pb-0">
                      <div className="min-w-0 truncate">
                        <span className="font-bold text-slate-800">{a.actor_role} {a.action}</span>
                        {a.actor_name && <span className="text-slate-500"> · {a.actor_name}</span>}
                      </div>
                      <span className="text-[10px] text-slate-400 shrink-0">{fmtDate(a.created_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Manual Install / Add-to-Home-Screen Instructions Modal */}
      {showMobileTipModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-slate-900/50 backdrop-blur-2xs">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-sm w-full p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Smartphone size={16} className="text-blue-600" /> Save Portal as Phone App
              </span>
              <button type="button" onClick={() => setShowMobileTipModal(false)} className="text-slate-400 hover:text-slate-700">
                <X size={18} />
              </button>
            </div>
            {isIos ? (
              <ol className="text-xs text-slate-700 space-y-2 bg-slate-50 border border-slate-200 rounded-xl p-3 list-decimal list-inside">
                <li>Tap <strong>Share</strong> at the bottom of Safari.</li>
                <li>Tap <strong>Add to Home Screen</strong>.</li>
                <li>Tap <strong>Add</strong> to save the shortcut icon.</li>
              </ol>
            ) : (
              <ol className="text-xs text-slate-700 space-y-2 bg-slate-50 border border-slate-200 rounded-xl p-3 list-decimal list-inside">
                <li>Tap Chrome/Edge browser menu (<strong>⋮</strong>).</li>
                <li>Select <strong>Add to Home screen</strong> or <strong>Install app</strong>.</li>
                <li>Tap <strong>Install / Add</strong> to save the shortcut.</li>
              </ol>
            )}
            <button
              type="button"
              onClick={() => setShowMobileTipModal(false)}
              className="w-full bg-slate-900 text-white rounded-xl py-2 text-xs font-semibold"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default StudentDashboard;
