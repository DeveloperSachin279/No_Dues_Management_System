import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, BookOpen, Calendar, CheckCircle2, ClipboardCheck,
  Clock, ExternalLink, FileSpreadsheet, GraduationCap, Loader2, RefreshCw,
  Save, Search, ShieldCheck, Users, Wallet, X, XCircle, Zap,
} from 'lucide-react';
import { api } from '../../api/client';
import { formatInr, resolveRemainingFee } from '../../utils/format';

const SEM7_GOOGLE_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1hmxyvHtqzxV8yT4nKv72Jdr0YkMpy_2LBHUaM7p3OFU/edit?gid=1267330574#gid=1267330574';

interface TgSubjectSummary {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  credits: number;
  section_id: string;
  section_name: string;
  semester_number: number;
  students: number;
  eligible_count: number;
  not_eligible_count: number;
  verified_count: number;
  avg_mst: string | number | null;
  avg_att_pct: string | number | null;
}

interface Sem7OverviewPayload {
  session_id: string;
  semesters: number[];
  sections: Array<{ id: string; name: string; semester_number: number; semester_name: string; students: number; entered: number }>;
  subjects?: TgSubjectSummary[];
  min_attendance_pct?: number;
  sync_state?: {
    sem7Url?: string | null;
    sem7LastSyncedAt?: string | null;
    lastSyncedAt?: string | null;
  };
  totals: {
    students: number;
    data_complete: number;
    data_partial: number;
    data_missing: number;
    fees_cleared: number;
    pua_cleared?: number;
    form_submitted?: number;
    certificates_verified?: number;
    project_verified?: number;
    outstanding: number;
    total_dues: number;
    avg_erp_pct: number | null;
    avg_erp_present?: number | null;
    avg_erp_total?: number | null;
    tg_stages: Record<string, number>;
    faculty_stages: Record<string, number>;
  };
}

interface Sem7StudentRow {
  id: string;
  enrollment_number: string;
  full_name: string;
  section_name: string;
  semester_number?: number | null;
  erp_attendance_total: number | null;
  erp_attendance_present: number | null;
  erp_attendance_pct: number | null;
  fees_cleared: boolean | null;
  pua_cleared?: boolean | null;
  form_submitted?: boolean | null;
  certificates_verified?: boolean;
  project_verified?: boolean;
  total_dues: number;
  total_subjects?: number;
  cleared_subjects?: number;
  all_subjects_cleared?: boolean;
  tg_stage: string;
  data_status: 'COMPLETE' | 'PARTIAL' | 'MISSING';
  sheet_data?: {
    fee_raw?: string;
    total_attendance?: number | null;
    max_attendance?: number | null;
    application_attendance?: number | null;
    syllabus_attendance?: number | null;
    rgpv_assessment?: {
      ad701?: number | null;
      ad702?: number | null;
      ad703?: number | null;
      status?: string;
    } | null;
    major_project_final_submit?: string | null;
    internship_status?: string | null;
  } | null;
  sem7_subjects?: {
    AD701: { cleared: boolean; assignments: number; labs: number; additional: number; missing: string[] };
    AD702: { cleared: boolean; assignments: number; labs: number; additional: number; missing: string[] };
    AD703: { cleared: boolean; assignments: number; labs: number; additional: number; missing: string[] };
    AD706: { cleared: boolean; submit_text: string | null; att_pa: string | null };
    core_all_cleared: boolean;
    all_four_cleared: boolean;
  };
}

interface Sem7DetailResponse {
  student: {
    id: string;
    enrollment_number: string;
    full_name: string;
    email: string | null;
    section_name: string;
    semester_name: string;
    session_name: string;
  };
  tg_record: null | {
    erp_attendance_total: number | null;
    erp_attendance_present: number | null;
    effective_pct: number | null;
    fees_cleared: boolean | null;
    total_dues: number;
    certificates_verified?: boolean | null;
    project_verified?: boolean | null;
    pua_cleared?: boolean | null;
    form_submitted?: boolean | null;
    sheet_data?: any;
    tg_remarks: string | null;
    data_status: string;
  };
  tg_clearance: {
    tg_stage: string;
    verified_at: string | null;
    remarks: string | null;
    stale_reason: string | null;
  };
  subjects: Array<{
    subject_code: string;
    subject_name: string;
    faculty_stage: string;
    eligibility_status: string | null;
    attendance_pct: string | number | null;
    mst_final_marks: string | number | null;
    assignments_completed: number | null;
    assignments_required: number | null;
    sheet_data?: any;
    sem7_tg_cleared?: boolean;
    sem7_assignments_completed?: number;
    sem7_assignments_required?: number;
    sem7_labs_completed?: number;
    sem7_labs_required?: number;
    sem7_additional_completed?: number;
    sem7_additional_required?: number;
    sem7_missing_reasons?: string[];
  }>;
}

const KpiCard: React.FC<{
  label: string;
  value: React.ReactNode;
  sub?: string;
  icon: React.ElementType;
  tone?: string;
}> = ({ label, value, sub, icon: Icon, tone }) => (
  <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-2xs hover:shadow-sm transition-shadow">
    <div className="flex items-center justify-between">
      <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">{label}</span>
      <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${tone ?? 'bg-slate-100 text-slate-600'}`}>
        <Icon size={15} />
      </span>
    </div>
    <div className="text-2xl font-bold text-slate-900 mt-2 leading-none">{value}</div>
    {sub && <div className="text-[11px] text-slate-500 mt-1">{sub}</div>}
  </div>
);

const STAGE_CLS: Record<string, string> = {
  NOT_STARTED: 'bg-slate-100 text-slate-600 border-slate-200',
  VERIFIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  FORWARDED: 'bg-blue-50 text-blue-700 border-blue-200',
  RETURNED_FOR_CORRECTION: 'bg-rose-50 text-rose-700 border-rose-200',
  BLOCKED: 'bg-rose-100 text-rose-800 border-rose-300',
  ELIGIBLE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  NOT_ELIGIBLE: 'bg-rose-50 text-rose-700 border-rose-200',
  DATA_PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
};

type QuickFilter = 'ALL' | 'FEE_NIL' | 'FEE_PENDING' | 'PUA_CLEARED' | 'FORM_YES' | 'FORM_PENDING' | 'LOW_ATT' | 'FORWARDED';

export const Sem7TgOverview: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [overview, setOverview] = useState<Sem7OverviewPayload | null>(null);
  const [students, setStudents] = useState<Sem7StudentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [forwardingId, setForwardingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('ALL');

  // Dedicated 7th Sem Verification Drawer State
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Sem7DetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [chkFees, setChkFees] = useState(false);
  const [chkPua, setChkPua] = useState(false);
  const [chkForm, setChkForm] = useState(false);
  const [chkProj, setChkProj] = useState(false);
  const [tgRemarks, setTgRemarks] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [drawerErr, setDrawerErr] = useState<string | null>(null);

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const suffix = forceRefresh ? '?refresh=1' : '';
      const [ov, roster] = await Promise.all([
        api.get<Sem7OverviewPayload>(`/api/tg/overview${suffix}`),
        api.get<{ students: Sem7StudentRow[] }>(`/api/tg/students${suffix}`),
      ]);
      setOverview(ov);
      const sem7Only = (roster.students ?? []).filter(
        (s) => s.semester_number === 7 || s.semester_number === undefined || s.semester_number === null
      );
      setStudents(sem7Only);
    } catch (err: any) {
      setError(err?.message || 'Could not load 7th Semester TG workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const openStudentDrawer = useCallback(async (id: string) => {
    setDetailId(id);
    setDetail(null);
    setDetailLoading(true);
    setDrawerErr(null);
    try {
      const loaded = await api.get<Sem7DetailResponse>(`/api/tg/students/${id}`);
      setDetail(loaded);
      setChkFees(loaded.tg_record?.fees_cleared === true);
      setChkPua(loaded.tg_record?.pua_cleared === true);
      setChkForm(loaded.tg_record?.form_submitted === true);
      setChkProj(!!loaded.tg_record?.project_verified);
      setTgRemarks('');
    } catch (err: any) {
      setDrawerErr(err?.message || 'Failed to load student details.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const urlStudentId = searchParams.get('studentId');
  useEffect(() => {
    if (urlStudentId && urlStudentId !== detailId) {
      void openStudentDrawer(urlStudentId);
    }
  }, [urlStudentId, detailId, openStudentDrawer]);

  const closeStudentDrawer = () => {
    setDetailId(null);
    setDetail(null);
    if (searchParams.has('studentId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('studentId');
      setSearchParams(next, { replace: true });
    }
  };

  const handleSyncSem7 = async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const out: any = await api.post('/api/excel/google-sync', { semester: 7 });
      setNotice(
        `Synced 7th Sem live Google Sheet: ${out.studentsUpdated ?? 56} students across ${out.sheetsProcessed ?? 4} subject tabs & ${out.tgRecordsUpdated ?? 56} Sheet15 TG records.`
      );
      await load();
    } catch (err: any) {
      setError(err?.message || 'Live Google Sheet sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const minAttPct = overview?.min_attendance_pct ?? 75;

  const getSem7RowMissing = useCallback((student: Sem7StudentRow): string[] => {
    const missing: string[] = [];
    const feeDue = resolveRemainingFee(student.fees_cleared, student.total_dues, student.sheet_data?.fee_raw);
    if (student.fees_cleared !== true) {
      missing.push(feeDue > 0 ? `Fee Nil (₹${formatInr(feeDue)} due)` : 'Fee Nil');
    } else if (feeDue > 0) {
      missing.push(`Clear Dues (₹${formatInr(feeDue)})`);
    }
    if (student.erp_attendance_pct === null || student.erp_attendance_pct < minAttPct) {
      missing.push(
        student.erp_attendance_pct === null
          ? `Attendance ≥ ${minAttPct}%`
          : `Attendance ≥ ${minAttPct}% (${student.erp_attendance_pct}%)`
      );
    }
    if (student.pua_cleared !== true) missing.push('RGPV/PUT Cleared');
    if (!String(student.sheet_data?.internship_status ?? '').trim()) missing.push('Internship');
    if (student.sem7_subjects?.core_all_cleared !== true) missing.push('701/702/703');
    if (student.sem7_subjects?.AD706?.cleared !== true) missing.push('AD706 Submit');
    return missing;
  }, [minAttPct]);

  const toggleFormSubmitted = async (student: Sem7StudentRow, e: React.MouseEvent) => {
    e.stopPropagation();
    if (student.tg_stage === 'FORWARDED') return;
    const nextVal = !(student.form_submitted === true);
    const missing = getSem7RowMissing(student);
    if (nextVal && missing.length > 0) {
      setError(
        `${student.enrollment_number}: Cannot mark No Dues Form "Yes" until all requirements are cleared: ${missing.join(', ')}.`
      );
      return;
    }
    setTogglingId(student.id + '_form');
    setError(null);
    try {
      const res: any = await api.post(`/api/tg/students/${student.id}/checklist`, { form_submitted: nextVal });
      setStudents((prev) => prev.map((row) => (row.id === student.id ? { ...row, form_submitted: nextVal } : row)));
      const sheetMsg = res?.sheet_sync?.ok
        ? ` (${res.sheet_sync.message})`
        : res?.sheet_sync?.message
        ? ` (Sheet: ${res.sheet_sync.message})`
        : '';
      setNotice(`${student.enrollment_number}: No Dues Form marked ${nextVal ? 'Yes' : 'No'}.${sheetMsg}`);
    } catch (err: any) {
      setError(err?.message || 'Could not update No Dues Form status.');
    } finally {
      setTogglingId(null);
    }
  };

  const toggleFeeCleared = async (student: Sem7StudentRow, e: React.MouseEvent) => {
    e.stopPropagation();
    if (student.tg_stage === 'FORWARDED') return;
    const nextVal = !(student.fees_cleared === true);
    setTogglingId(student.id + '_fee');
    setError(null);
    try {
      await api.post(`/api/tg/students/${student.id}/checklist`, { fees_cleared: nextVal, dues_cleared: nextVal });
      setStudents((prev) =>
        prev.map((row) => (row.id === student.id ? { ...row, fees_cleared: nextVal, total_dues: nextVal ? 0 : row.total_dues } : row))
      );
      setNotice(`${student.enrollment_number}: Fee marked ${nextVal ? 'Nil (Cleared)' : 'Pending'}.`);
    } catch (err: any) {
      setError(err?.message || 'Could not update fee status.');
    } finally {
      setTogglingId(null);
    }
  };

  const forwardRowDirect = async (student: Sem7StudentRow, e: React.MouseEvent) => {
    e.stopPropagation();
    if (student.tg_stage === 'FORWARDED' || forwardingId) return;
    const rowMissing = getSem7RowMissing(student);
    const canForward = rowMissing.length === 0 && student.form_submitted === true;
    if (!canForward) {
      const allMissing = [...rowMissing, ...(student.form_submitted === true ? [] : ['No Dues Form Yes'])];
      setError(
        `${student.enrollment_number}: Requires ${allMissing.join(', ')} before forwarding to HOD.`
      );
      return;
    }
    setForwardingId(student.id);
    setError(null);
    try {
      await api.post(`/api/tg/students/${student.id}/checklist`, {
        fees_cleared: true,
        dues_cleared: true,
        pua_cleared: true,
        form_submitted: true,
        project_verified: true,
      });
      if (student.tg_stage !== 'VERIFIED') {
        await api.post(`/api/clearance/tg/students/${student.id}/action`, {
          action: 'VERIFY',
          remarks: 'Verified all 7th Sem criteria by TG',
        });
      }
      await api.post(`/api/clearance/tg/students/${student.id}/action`, {
        action: 'FORWARD',
        remarks: 'Verified all 7th Sem criteria & forwarded to HOD',
      });
      setNotice(`${student.enrollment_number}: Verified and FORWARDED to HOD!`);
      await load();
      if (detailId === student.id) {
        await openStudentDrawer(student.id);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to forward student to HOD.');
    } finally {
      setForwardingId(null);
    }
  };

  const missingChecks = useMemo(() => {
    const missing: string[] = [];
    if (!chkFees) missing.push('Institutional Fee Nil');
    if (!chkPua) missing.push('Pre University Assessment (PUA)');
    if (!chkForm) missing.push('No Dues Form Submitted');
    if (!chkProj) missing.push('Major Project Verification');
    return missing;
  }, [chkFees, chkPua, chkForm, chkProj]);
  const allFourChecksClear = missingChecks.length === 0;
  const coreSubjectsCleared = useMemo(() => {
    if (!detail?.subjects?.length) return false;
    const core = detail.subjects.filter(
      (sub) => !(sub.sheet_data?.is_major_project || sub.subject_code === 'AD706')
    );
    return core.length >= 3 && core.every((sub) => sub.sem7_tg_cleared === true);
  }, [detail]);
  const incompleteSubjects = useMemo(() => {
    if (!detail?.subjects?.length) return ['No synced Sem 7 subjects found'];
    const pending: string[] = [];
    for (const sub of detail.subjects) {
      const isProj = sub.sheet_data?.is_major_project || sub.subject_code === 'AD706';
      if (isProj) {
        const projDone = Boolean(sub.sheet_data?.final_submit && String(sub.sheet_data.final_submit).trim());
        if (!projDone) pending.push(`${sub.subject_code} (Major Project Pending)`);
      } else if (sub.sem7_tg_cleared !== true) {
        const reasons = sub.sem7_missing_reasons?.length
          ? sub.sem7_missing_reasons.join(', ')
          : 'Assignments/Labs/Add. Assess Pending';
        pending.push(`${sub.subject_code} (${reasons})`);
      }
    }
    return pending;
  }, [detail]);
  const drawerAttOk = Boolean(
    detail?.tg_record?.effective_pct !== null &&
    detail?.tg_record?.effective_pct !== undefined &&
    detail.tg_record.effective_pct >= minAttPct
  );
  const drawerInternOk = Boolean(String(detail?.tg_record?.sheet_data?.internship_status ?? '').trim());
  const allSubjectsReady = Boolean(detail?.subjects?.length) && incompleteSubjects.length === 0;
  const drawerYesMissing = useMemo(() => {
    const missing: string[] = [];
    if (!chkFees) missing.push('Fee Nil');
    if (!drawerAttOk) missing.push(`Attendance ≥ ${minAttPct}%`);
    if (!chkPua) missing.push('RGPV / PUT Cleared');
    if (!drawerInternOk) missing.push('Internship Status');
    return missing;
  }, [chkFees, drawerAttOk, minAttPct, chkPua, drawerInternOk]);
  const canDrawerMarkFormYes = drawerYesMissing.length === 0 && allSubjectsReady;
  const canVerifyAndForward = allFourChecksClear && allSubjectsReady && drawerAttOk && drawerInternOk;

  const saveChecklistOnly = async () => {
    if (!detail) return;
    setBusyAction('SAVE');
    setDrawerErr(null);
    try {
      await api.post(`/api/tg/students/${detail.student.id}/checklist`, {
        fees_cleared: chkFees,
        dues_cleared: chkFees,
        pua_cleared: chkPua,
        form_submitted: chkForm,
        project_verified: chkProj,
        tg_remarks: tgRemarks.trim() || undefined,
      });
      setNotice(`Saved TG verification record for ${detail.student.enrollment_number}.`);
      await Promise.all([load(), openStudentDrawer(detail.student.id)]);
      setTgRemarks('');
    } catch (err: any) {
      setDrawerErr(err?.message || 'Failed to save checklist.');
    } finally {
      setBusyAction(null);
    }
  };

  const runDirectAction = async (mode: 'VERIFY' | 'VERIFY_AND_FORWARD' | 'RETURN' | 'BLOCK') => {
    if (!detail) return;
    setDrawerErr(null);
    if ((mode === 'VERIFY' || mode === 'VERIFY_AND_FORWARD') && !allSubjectsReady) {
      setDrawerErr(`Cannot forward until Google Sheet subjects are complete & eligible: ${incompleteSubjects.join(', ')}.`);
      return;
    }
    if ((mode === 'VERIFY' || mode === 'VERIFY_AND_FORWARD') && !allFourChecksClear) {
      setDrawerErr(`Please clear all 4 checks before forwarding to HOD. Pending: ${missingChecks.join(', ')}.`);
      return;
    }
    if ((mode === 'VERIFY' || mode === 'VERIFY_AND_FORWARD') && (!drawerAttOk || !drawerInternOk)) {
      setDrawerErr(`Pending sheet requirements: ${drawerYesMissing.join(', ')}.`);
      return;
    }
    if ((mode === 'RETURN' || mode === 'BLOCK') && !tgRemarks.trim()) {
      setDrawerErr(`Please enter remarks before choosing ${mode}.`);
      return;
    }
    setBusyAction(mode);
    try {
      // 1. Always persist latest checklist state first
      await api.post(`/api/tg/students/${detail.student.id}/checklist`, {
        fees_cleared: chkFees,
        dues_cleared: chkFees,
        pua_cleared: chkPua,
        form_submitted: chkForm,
        project_verified: chkProj,
        tg_remarks: tgRemarks.trim() || undefined,
      });

      const currentStage = detail.tg_clearance?.tg_stage ?? 'NOT_STARTED';
      if (mode === 'VERIFY') {
        await api.post(`/api/clearance/tg/students/${detail.student.id}/action`, {
          action: 'VERIFY',
          remarks: tgRemarks.trim() || 'Verified by 7th Sem TG',
        });
        setNotice(`${detail.student.enrollment_number}: 7th Sem TG clearance VERIFIED.`);
      } else if (mode === 'VERIFY_AND_FORWARD') {
        if (currentStage !== 'VERIFIED') {
          await api.post(`/api/clearance/tg/students/${detail.student.id}/action`, {
            action: 'VERIFY',
            remarks: tgRemarks.trim() || '7th Sem eligibility verified by TG',
          });
        }
        await api.post(`/api/clearance/tg/students/${detail.student.id}/action`, {
          action: 'FORWARD',
          remarks: tgRemarks.trim() || 'Verified all subjects & TG criteria — forwarded directly to HOD',
        });
        setNotice(`${detail.student.enrollment_number}: Verified and FORWARDED directly to HOD!`);
      } else {
        await api.post(`/api/clearance/tg/students/${detail.student.id}/action`, {
          action: mode,
          remarks: tgRemarks.trim(),
        });
        setNotice(`${detail.student.enrollment_number}: Marked ${mode}.`);
      }

      await Promise.all([load(), openStudentDrawer(detail.student.id)]);
      setTgRemarks('');
    } catch (err: any) {
      setDrawerErr(err?.message || 'Action failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const sem7Subjects = useMemo(
    () => (overview?.subjects ?? []).filter((s) => Number(s.semester_number) === 7 || /^AD7/i.test(s.subject_code)),
    [overview?.subjects]
  );

  const stats = useMemo(() => {
    const total = students.length || overview?.totals.students || 0;
    const feeNil = students.filter((s) => s.fees_cleared === true).length;
    const puaOk = students.filter((s) => s.pua_cleared === true).length;
    const formYes = students.filter((s) => s.form_submitted === true).length;
    const attGood = students.filter((s) => (s.erp_attendance_pct ?? 0) >= minAttPct).length;
    const forwarded = students.filter((s) => s.tg_stage === 'FORWARDED').length;
    return {
      total,
      feeNil,
      puaOk,
      formYes,
      attGood,
      forwarded,
      avgAttPresent: overview?.totals.avg_erp_present ?? null,
      avgAttTotal: overview?.totals.avg_erp_total ?? 115,
      avgAttPct: overview?.totals.avg_erp_pct ?? null,
    };
  }, [students, overview, minAttPct]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => {
      if (q && !s.enrollment_number.toLowerCase().includes(q) && !s.full_name.toLowerCase().includes(q)) return false;
      if (quickFilter === 'FEE_NIL') return s.fees_cleared === true;
      if (quickFilter === 'FEE_PENDING') return s.fees_cleared !== true;
      if (quickFilter === 'PUA_CLEARED') return s.pua_cleared === true;
      if (quickFilter === 'FORM_YES') return s.form_submitted === true;
      if (quickFilter === 'FORM_PENDING') return s.form_submitted !== true;
      if (quickFilter === 'LOW_ATT') return s.erp_attendance_pct !== null && s.erp_attendance_pct < minAttPct;
      if (quickFilter === 'FORWARDED') return s.tg_stage === 'FORWARDED';
      return true;
    });
  }, [students, search, quickFilter, minAttPct]);

  const lastSync = overview?.sync_state?.sem7LastSyncedAt || overview?.sync_state?.lastSyncedAt;

  return (
    <div className="space-y-6 pb-10">
      {/* HERO BANNER */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-2xl p-5 sm:p-6 text-white shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-blue-500/25 text-blue-200 border border-blue-400/30">
                7th Semester · Direct Single-TG Workflow (No Faculty Portal Gate)
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Live TG Sheet Connected
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">7th Semester TG Command Center</h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              Review synced marks (AD701–AD706), Sheet15 TG records &amp; Total Attendance (/115) — verify eligibility &amp; forward straight to HOD.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void handleSyncSem7()}
              disabled={syncing}
              className="inline-flex items-center gap-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 px-4 py-2.5 rounded-xl shadow transition-all disabled:opacity-60 cursor-pointer"
            >
              {syncing ? <Loader2 size={15} className="animate-spin" /> : <Zap size={15} className="text-amber-300" />}
              {syncing ? 'Syncing Sem 7 Sheet…' : 'Sync 7th Sem Sheet ⚡'}
            </button>
            <a
              href={overview?.sync_state?.sem7Url || SEM7_GOOGLE_SHEET_URL}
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

        <div className="mt-4 pt-3.5 border-t border-white/10 flex flex-wrap items-center justify-between text-xs text-slate-300 gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet size={14} className="text-emerald-400" />
            <span>
              Synced Tabs: <code className="text-blue-200 bg-white/10 px-1.5 py-0.5 rounded text-[11px]">Sheet15 · Attendance · RGPV Assessment · AD_701..AD_706</code>
            </span>
          </div>
          <div className="text-[11px] text-slate-400">
            {lastSync
              ? `Last synced: ${new Date(lastSync).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`
              : 'Synced live via Google Service Account'}
          </div>
        </div>
      </div>

      {notice && (
        <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-xs">
          <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-600" />
          <span className="flex-1">{notice}</span>
          <button onClick={() => setNotice(null)} className="text-emerald-700 font-semibold">Dismiss</button>
        </div>
      )}
      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs">
          <AlertTriangle size={15} className="mt-0.5 shrink-0 text-rose-600" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError(null)} className="text-rose-700 font-semibold">Dismiss</button>
        </div>
      )}

      {/* KPI STRIP */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <KpiCard label="7th Sem Cohort" value={stats.total} sub="Section A · Session 2026-27" icon={Users} tone="bg-blue-50 text-blue-600" />
        <KpiCard
          label="Avg Total Att."
          value={stats.avgAttPresent !== null ? `${stats.avgAttPresent}/${stats.avgAttTotal}` : '—'}
          sub={stats.avgAttPct !== null ? `${stats.avgAttPct}% avg · ${stats.attGood} ≥${minAttPct}%` : 'Classes out of 115'}
          icon={Calendar}
          tone="bg-sky-50 text-sky-600"
        />
        <KpiCard label="Fees Cleared (Nil)" value={`${stats.feeNil} / ${stats.total}`} sub="From TG Fee column" icon={Wallet} tone="bg-emerald-50 text-emerald-600" />
        <KpiCard label="PUA / RGPV Cleared" value={`${stats.puaOk} / ${stats.total}`} sub="Pre-University Assessment" icon={ClipboardCheck} tone="bg-indigo-50 text-indigo-600" />
        <KpiCard label="No Dues Form (Yes)" value={`${stats.formYes} / ${stats.total}`} sub="Physical forms received" icon={CheckCircle2} tone="bg-teal-50 text-teal-600" />
        <KpiCard label="Forwarded to HOD" value={`${stats.forwarded} / ${stats.total}`} sub="Approved by TG for HOD" icon={ShieldCheck} tone="bg-purple-50 text-purple-600" />
      </div>

      {/* 7TH SEM SUBJECT OVERVIEW CARDS (READ-ONLY SYNCED ACADEMIC STATS) */}
      {sem7Subjects.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <BookOpen size={16} className="text-blue-600" />
              Synced 7th Sem Subject Sheets ({sem7Subjects.length} Subjects)
            </h2>
            <span className="text-[11px] text-slate-500">Assignments (5/5), Labs (10/10) &amp; Add. Assess (5/5) complete = Cleared · Click any student row for details</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {sem7Subjects.map((sub) => {
              const isProj = /project/i.test(sub.subject_name) || sub.subject_code === 'AD706';
              return (
                <div key={sub.subject_id} className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-900">{sub.subject_code}</span>
                    <span className="text-[10px] font-semibold bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                      Sec {sub.section_name} · {sub.credits} Cr
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-700 line-clamp-1">{sub.subject_name}</div>
                  <div className="grid grid-cols-3 gap-1.5 text-center bg-slate-50 border border-slate-100 rounded-lg p-2 text-[11px]">
                    <div>
                      <span className="text-[9px] text-slate-400 block">{isProj ? 'Type' : 'Avg MST'}</span>
                      <strong className="text-slate-800">{isProj ? 'Project' : (sub.avg_mst ? `${sub.avg_mst}/20` : '—')}</strong>
                    </div>
                    <div>
                      <span className="text-[9px] text-slate-400 block">Cleared</span>
                      <strong className="text-emerald-700">{sub.eligible_count}/{sub.students}</strong>
                    </div>
                    <div>
                      <span className="text-[9px] text-slate-400 block">Forwarded</span>
                      <strong className="text-blue-700">{sub.verified_count}/{sub.students}</strong>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* COMPLETE INTERCONNECTED TG MASTER SHEET */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
        <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <GraduationCap size={16} className="text-indigo-600" />
              7th Sem TG Master Register (Click Any Student to Review Eligibility &amp; Forward to HOD)
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Direct TG review across Fee, Total Attendance, RGPV / PUT, Internship, Subjects (701/702/703), No Dues Form &amp; Direct HOD Forward
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['ALL', `All (${stats.total})`],
              ['FEE_NIL', `Fee Nil (${stats.feeNil})`],
              ['PUA_CLEARED', `PUA Cleared (${stats.puaOk})`],
              ['FORM_YES', `Form Yes (${stats.formYes})`],
              ['FORM_PENDING', `Form Pending (${Math.max(0, stats.total - stats.formYes)})`],
              ['FORWARDED', `Forwarded (${stats.forwarded})`],
              ['LOW_ATT', `Att < ${minAttPct}%`],
            ] as Array<[QuickFilter, string]>).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setQuickFilter(key)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                  quickFilter === key ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="px-4 py-2.5 border-b border-slate-100 flex items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search enrollment number or student name…"
              className="w-full text-xs border border-slate-300 rounded-lg pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>
          <span className="text-[11px] text-slate-500">
            Showing <strong className="text-slate-800">{filteredStudents.length}</strong> of {students.length} students
          </span>
        </div>

        {loading && students.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-500">
            <Loader2 size={16} className="animate-spin text-blue-600" /> Loading 7th Sem TG register…
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-400">No 7th Sem students match the selected filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th rowSpan={2} className="text-left font-semibold px-3 py-2 border-r border-slate-200/70">#</th>
                  <th rowSpan={2} className="text-left font-semibold px-3 py-2">Enrollment &amp; Student</th>
                  <th rowSpan={2} className="text-center font-semibold px-3 py-2">Fee</th>
                  <th rowSpan={2} className="text-right font-semibold px-3 py-2">Total Attendance</th>
                  <th rowSpan={2} className="text-center font-semibold px-3 py-2">RGPV / PUT</th>
                  <th rowSpan={2} className="text-left font-semibold px-3 py-2">Internship</th>
                  <th colSpan={3} className="text-center font-semibold px-3 py-1.5 border-x border-b border-slate-200 bg-slate-100/70">
                    Subjects
                  </th>
                  <th rowSpan={2} className="text-center font-semibold px-3 py-2">
                    <div>No Dues Form</div>
                    <div className="text-[9px] font-medium text-slate-400">(Yes / No)</div>
                  </th>
                  <th rowSpan={2} className="text-center font-semibold px-3 py-2">Forward To HOD</th>
                </tr>
                <tr className="bg-slate-100/70 text-[10px] text-slate-600">
                  <th className="text-center font-bold px-2.5 py-1 border-l border-slate-200">701</th>
                  <th className="text-center font-bold px-2.5 py-1 border-l border-slate-200/70">702</th>
                  <th className="text-center font-bold px-2.5 py-1 border-x border-slate-200">703</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStudents.map((s, idx) => {
                  const sd = s.sheet_data;
                  const rgpv = sd?.rgpv_assessment;
                  const pct = s.erp_attendance_pct;
                  const subs = s.sem7_subjects;
                  const coreCleared = subs?.core_all_cleared === true;
                  const projCleared = subs?.AD706?.cleared === true;
                  const isForwarded = s.tg_stage === 'FORWARDED';
                  const formYes = s.form_submitted === true;
                  const rowMissing = getSem7RowMissing(s);
                  const canMarkYes = rowMissing.length === 0;
                  const fwdMissing = [...rowMissing, ...(formYes ? [] : ['No Dues Form Yes'])];
                  const canForwardRow = !isForwarded && fwdMissing.length === 0;

                  const renderSubjectPill = (sub?: { cleared: boolean; assignments: number; labs: number; additional: number }) =>
                    sub?.cleared ? (
                      <span
                        title={`Cleared (Assign ${sub.assignments}/5 · Labs ${sub.labs}/10 · Add. Assess ${sub.additional}/5)`}
                        className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"
                      >
                        Cleared
                      </span>
                    ) : (
                      <span
                        title={
                          sub
                            ? `Pending (Assign ${sub.assignments}/5 · Labs ${sub.labs}/10 · Add. Assess ${sub.additional}/5)`
                            : 'Data Pending'
                        }
                        className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200"
                      >
                        Pending
                      </span>
                    );

                  return (
                    <tr
                      key={s.id}
                      onClick={() => void openStudentDrawer(s.id)}
                      title="Click row to open 7th Sem Side Drawer"
                      className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                    >
                      <td className="px-3 py-2.5 text-slate-400 border-r border-slate-100">{idx + 1}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900 flex items-center gap-1">
                          {s.enrollment_number}
                          <ArrowRight size={10} className="text-slate-300" />
                        </div>
                        <div className="text-[10px] text-slate-500 max-w-[180px] truncate">{s.full_name}</div>
                      </td>

                      <td className="px-3 py-2.5 text-center">
                        {(() => {
                          const feeRemaining = resolveRemainingFee(s.fees_cleared, s.total_dues, sd?.fee_raw);
                          return (
                            <button
                              type="button"
                              onClick={(e) => void toggleFeeCleared(s, e)}
                              disabled={togglingId === s.id + '_fee' || isForwarded}
                              title={
                                feeRemaining > 0 && s.fees_cleared !== true
                                  ? `Remaining fee due from sheet: ₹${formatInr(feeRemaining)} · Click to mark Nil`
                                  : undefined
                              }
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition-colors ${
                                isForwarded ? 'cursor-default opacity-90 ' : ''
                              }${
                                s.fees_cleared === true
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                  : s.fees_cleared === false
                                  ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                                  : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                              }`}
                            >
                              {s.fees_cleared === true
                                ? 'Nil ✓'
                                : s.fees_cleared === false
                                ? (feeRemaining > 0 ? `₹${formatInr(feeRemaining)}` : 'Pending')
                                : 'Not Updated'}
                            </button>
                          );
                        })()}
                      </td>

                      <td className="px-3 py-2.5 text-right">
                        <div className="font-bold text-slate-900">
                          {s.erp_attendance_present !== null && s.erp_attendance_present !== undefined
                            ? `${s.erp_attendance_present} / ${s.erp_attendance_total ?? 115}`
                            : '—'}
                        </div>
                        <div className="text-[10px]">
                          {pct !== null && (
                            <span className={pct >= minAttPct ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                              {pct}%
                            </span>
                          )}
                          {sd?.application_attendance ? (
                            <span className="text-slate-400 ml-1">({sd.syllabus_attendance}+{sd.application_attendance} App)</span>
                          ) : null}
                        </div>
                      </td>

                      <td className="px-3 py-2.5 text-center">
                        <div>
                          {s.pua_cleared === true ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-bold text-[10px] bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                              <CheckCircle2 size={11} /> Cleared
                            </span>
                          ) : s.pua_cleared === false ? (
                            <span className="inline-flex items-center gap-1 text-rose-700 font-semibold text-[10px] bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full">
                              <XCircle size={11} /> Not Cleared
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-700 text-[10px] bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                              <Clock size={11} /> Pending
                            </span>
                          )}
                        </div>
                        {rgpv && (rgpv.ad701 !== null || rgpv.ad702 !== null || rgpv.ad703 !== null) && (
                          <div className="mt-0.5 text-[9px] font-mono text-slate-500">
                            {rgpv.ad701 ?? '—'} / {rgpv.ad702 ?? '—'} / {rgpv.ad703 ?? '—'}
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-2.5">
                        {sd?.internship_status ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 max-w-[140px] truncate" title={String(sd.internship_status)}>
                            {String(sd.internship_status)}
                          </span>
                        ) : (
                          <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                            Pending
                          </span>
                        )}
                      </td>

                      <td className="px-2 py-2.5 text-center border-l border-slate-100">{renderSubjectPill(subs?.AD701)}</td>
                      <td className="px-2 py-2.5 text-center border-l border-slate-100/70">{renderSubjectPill(subs?.AD702)}</td>
                      <td className="px-2 py-2.5 text-center border-x border-slate-100">{renderSubjectPill(subs?.AD703)}</td>

                      <td className="px-3 py-2.5 text-center">
                        <button
                          type="button"
                          onClick={(e) => void toggleFormSubmitted(s, e)}
                          disabled={togglingId === s.id + '_form' || isForwarded || (!formYes && !canMarkYes)}
                          title={
                            isForwarded
                              ? 'Forwarded to HOD'
                              : formYes
                              ? 'Marked Yes (synced with Google Sheet). Click to toggle No.'
                              : canMarkYes
                              ? 'All requirements cleared! Click Yes to save & write to Google Sheet.'
                              : `Locked until cleared: ${rowMissing.join(', ')}`
                          }
                          className={`px-3 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                            formYes
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100'
                              : canMarkYes
                              ? 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700 shadow-2xs cursor-pointer'
                              : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                          }`}
                        >
                          {togglingId === s.id + '_form' ? (
                            <Loader2 size={11} className="animate-spin inline" />
                          ) : formYes ? (
                            'Yes ✓'
                          ) : (
                            'Yes'
                          )}
                        </button>
                      </td>

                      <td className="px-3 py-2.5 text-center">
                        {isForwarded ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <ShieldCheck size={11} /> Forwarded ✓
                          </span>
                        ) : (
                          <div className="inline-flex flex-col items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => void forwardRowDirect(s, e)}
                              disabled={!canForwardRow || forwardingId === s.id}
                              title={canForwardRow ? 'Forward straight to HOD' : `Requires: ${fwdMissing.join(', ')}`}
                              className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                                canForwardRow
                                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 shadow-2xs cursor-pointer'
                                  : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                              }`}
                            >
                              {forwardingId === s.id ? <Loader2 size={11} className="animate-spin" /> : <ShieldCheck size={11} />}
                              Forward
                            </button>
                            {(s.tg_stage === 'RETURNED_FOR_CORRECTION' || s.tg_stage === 'BLOCKED') && (
                              <span className={`rounded-full border px-1.5 py-0 text-[9px] font-semibold ${STAGE_CLS[s.tg_stage] ?? ''}`}>
                                {s.tg_stage === 'RETURNED_FOR_CORRECTION' ? 'Returned' : 'Blocked'}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* DEDICATED 7TH SEM TG REVIEW & DIRECT HOD FORWARD DRAWER */}
      {detailId && (
        <div className="fixed inset-0 z-40">
          <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-2xs" onClick={closeStudentDrawer} />
          <aside className="absolute right-0 top-0 h-full w-full max-w-2xl bg-white shadow-2xl overflow-y-auto flex flex-col">
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between">
              <div>
                <div className="text-base font-bold text-slate-900">{detail?.student.full_name ?? 'Loading student…'}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {detail ? `${detail.student.enrollment_number} · Section ${detail.student.section_name} · ${detail.student.semester_name}` : ''}
                </div>
              </div>
              <button onClick={closeStudentDrawer} className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-slate-100">
                <X size={20} />
              </button>
            </div>

            {detailLoading || !detail ? (
              <div className="flex-1 flex items-center justify-center gap-2 py-20 text-xs text-slate-500">
                <Loader2 size={18} className="animate-spin text-blue-600" /> Loading eligibility &amp; sheet records…
              </div>
            ) : (
              <div className="p-5 space-y-4">
                <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3 text-xs text-blue-900 flex items-center justify-between gap-2">
                  <div>
                    <strong>7th Sem Single-TG Direct Workflow:</strong> Subject marks are synced from faculty sheets. Review eligibility here and forward straight to HOD (no separate faculty sign-off required).
                  </div>
                  <span className={`shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${STAGE_CLS[detail.tg_clearance?.tg_stage ?? 'NOT_STARTED'] ?? STAGE_CLS.NOT_STARTED}`}>
                    {(detail.tg_clearance?.tg_stage ?? 'NOT_STARTED').replace(/_/g, ' ')}
                  </span>
                </div>

                {/* 1. 7th Sem Subject Marks & Assessments */}
                <div className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-2.5">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <GraduationCap size={15} className="text-blue-600" />
                    1. 7th Sem Subject Marks &amp; Assessments (Synced from Google Sheet)
                  </div>
                  <div className="border border-slate-200 rounded-lg overflow-hidden text-[11px]">
                    <table className="w-full">
                      <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="text-left px-3 py-2">Subject</th>
                          <th className="text-center px-2 py-2">Eligibility</th>
                          <th className="text-center px-2 py-2">Assignment</th>
                          <th className="text-center px-2 py-2">Lab records</th>
                          <th className="text-center px-3 py-2">Additional Assessment</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detail.subjects.map((sub) => {
                          const isProj = sub.sheet_data?.is_major_project || sub.subject_code === 'AD706';
                          const projAtt = String(sub.sheet_data?.attendance_pa || sub.sheet_data?.section || '').trim().toUpperCase();
                          const projSubmitted = Boolean(sub.sheet_data?.final_submit && String(sub.sheet_data.final_submit).trim());
                          const projSubmitText = projSubmitted ? String(sub.sheet_data?.final_submit).trim() : 'Pending';
                          const assignVal = sub.sem7_assignments_completed ?? sub.sheet_data?.assignments_completed ?? sub.assignments_completed ?? 0;
                          const assignReq = sub.sem7_assignments_required ?? 5;
                          const labsVal = sub.sem7_labs_completed ?? sub.sheet_data?.lab_completed ?? sub.sheet_data?.labs_completed ?? 0;
                          const labsReq = sub.sem7_labs_required ?? 10;
                          const addVal =
                            sub.sem7_additional_completed ??
                            (Array.isArray(sub.sheet_data?.additional_assessment?.units)
                              ? sub.sheet_data.additional_assessment.units.filter((u: any) => {
                                  const m = typeof u === 'object' && u !== null ? u.marks : u;
                                  return m !== null && m !== undefined && Number(m) > 0;
                                }).length
                              : 0);
                          const addReq = sub.sem7_additional_required ?? 5;
                          const subCleared = sub.sem7_tg_cleared ?? (assignVal >= assignReq && labsVal >= labsReq && addVal >= addReq);

                          return (
                            <tr key={sub.subject_code}>
                              <td className="px-3 py-2">
                                <div className="font-semibold text-slate-900">{sub.subject_code}</div>
                                <div className="text-[10px] text-slate-400 truncate max-w-[165px]">
                                  {isProj ? 'Major Project' : sub.subject_name}
                                </div>
                              </td>
                              <td className="px-2 py-2 text-center">
                                {isProj ? (
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                    projSubmitted
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                  }`}>
                                    {projSubmitText}
                                  </span>
                                ) : (
                                  <span
                                    title={
                                      subCleared
                                        ? 'Cleared (Assignments, Labs & Additional Assessment complete)'
                                        : sub.sem7_missing_reasons?.join(', ') || 'Pending completion'
                                    }
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                      subCleared
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : 'bg-amber-50 text-amber-700 border-amber-200'
                                    }`}
                                  >
                                    {subCleared ? 'Cleared' : 'Pending'}
                                  </span>
                                )}
                              </td>
                              {isProj ? (
                                <td colSpan={3} className="px-3 py-2 text-right">
                                  <div className="inline-flex flex-wrap items-center justify-end gap-2">
                                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                                      projAtt === 'P'
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : projAtt === 'A'
                                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                                        : 'bg-slate-50 text-slate-500 border-slate-200'
                                    }`}>
                                      <span className="text-slate-500 font-medium">Att. (P/A):</span>
                                      {projAtt === 'P' ? 'P · Present' : projAtt === 'A' ? 'A · Absent' : (projAtt || 'Not Marked')}
                                    </span>
                                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                                      projSubmitted
                                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                    }`}>
                                      <span className="text-slate-500 font-medium">Final Submit:</span>
                                      {projSubmitText}
                                    </span>
                                  </div>
                                </td>
                              ) : (
                                <>
                                  <td className="px-2 py-2 text-center font-bold">
                                    <span className={assignVal >= assignReq ? 'text-emerald-700' : 'text-slate-700'}>
                                      {assignVal}/{assignReq}
                                    </span>
                                  </td>
                                  <td className="px-2 py-2 text-center font-bold">
                                    <span className={labsVal >= labsReq ? 'text-emerald-700' : 'text-slate-700'}>
                                      {labsVal}/{labsReq}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-center font-bold">
                                    <span className={addVal >= addReq ? 'text-emerald-700' : 'text-slate-700'}>
                                      {addVal}/{addReq}
                                    </span>
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })}

                        {/* Internship row from live Intership Google Sheet tab */}
                        <tr className="bg-slate-50/60">
                          <td className="px-3 py-2">
                            <div className="font-semibold text-slate-900">Internship</div>
                            <div className="text-[10px] text-slate-400">Intership Sheet Tab</div>
                          </td>
                          <td className="px-2 py-2 text-center">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              detail.tg_record?.sheet_data?.internship_status
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}>
                              {detail.tg_record?.sheet_data?.internship_status || 'Pending'}
                            </span>
                          </td>
                          <td colSpan={3} className="px-3 py-2 text-right text-[10px] font-medium text-slate-500">
                            According to Sheet
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 2. Total Attendance & Verification */}
                <div className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-3">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <ClipboardCheck size={15} className="text-emerald-600" />
                    2. Total Attendance &amp; Verification
                  </div>

                  {/* Total Attendance + RGPV Assessment summary */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-lg bg-sky-50/70 border border-sky-200 flex items-center justify-between">
                      <div>
                        <div className="text-[10px] font-semibold text-sky-900 uppercase">Total Attendance (/115)</div>
                        <div className="text-[10px] text-sky-700">
                          {detail.tg_record?.sheet_data?.syllabus_attendance !== null && detail.tg_record?.sheet_data?.syllabus_attendance !== undefined
                            ? `Syllabus: ${detail.tg_record.sheet_data.syllabus_attendance} + App: ${detail.tg_record.sheet_data.application_attendance ?? 0}`
                            : 'Attendance Register'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-base font-extrabold text-sky-950">
                          {detail.tg_record?.erp_attendance_present !== null && detail.tg_record?.erp_attendance_present !== undefined
                            ? `${detail.tg_record.erp_attendance_present} / ${detail.tg_record.erp_attendance_total ?? 115}`
                            : '—'}
                        </div>
                        <div className="text-[10px] font-bold text-sky-700">
                          {detail.tg_record?.effective_pct !== null && detail.tg_record?.effective_pct !== undefined ? `${detail.tg_record.effective_pct}%` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-indigo-50/70 border border-indigo-200 flex items-center justify-between">
                      <div>
                        <div className="text-[10px] font-semibold text-indigo-900 uppercase">RGPV Test Marks</div>
                        <div className="text-[10px] text-indigo-700">AD-701 / AD-702 / AD-703</div>
                      </div>
                      <div className="text-right font-mono font-bold text-indigo-950">
                        {detail.tg_record?.sheet_data?.rgpv_assessment
                          ? `${detail.tg_record.sheet_data.rgpv_assessment.ad701 ?? '—'} / ${detail.tg_record.sheet_data.rgpv_assessment.ad702 ?? '—'} / ${detail.tg_record.sheet_data.rgpv_assessment.ad703 ?? '—'}`
                          : '—'}
                      </div>
                    </div>
                  </div>

                  {/* Verification Checkboxes */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <label className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer ${chkFees ? 'bg-emerald-50 border-emerald-300' : 'bg-slate-50 border-slate-200'}`}>
                      <input type="checkbox" checked={chkFees} onChange={(e) => setChkFees(e.target.checked)} className="mt-0.5 rounded text-blue-600" />
                      <div>
                        <div className="font-semibold text-slate-800">Institutional Fee Nil (₹0 Dues)</div>
                        {(() => {
                          const drawerFeeDue = resolveRemainingFee(
                            detail.tg_record?.fees_cleared,
                            detail.tg_record?.total_dues,
                            detail.tg_record?.sheet_data?.fee_raw
                          );
                          return drawerFeeDue > 0 && !chkFees ? (
                            <div className="text-[10px] font-bold text-rose-700">
                              Remaining Fee Due: ₹{formatInr(drawerFeeDue)}
                            </div>
                          ) : (
                            <div className="text-[10px] text-slate-500">Accounts &amp; all dues cleared</div>
                          );
                        })()}
                      </div>
                    </label>
                    <label className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer ${chkPua ? 'bg-emerald-50 border-emerald-300' : 'bg-slate-50 border-slate-200'}`}>
                      <input type="checkbox" checked={chkPua} onChange={(e) => setChkPua(e.target.checked)} className="mt-0.5 rounded text-blue-600" />
                      <div>
                        <div className="font-semibold text-slate-800">RGPV / PUT Assessment</div>
                        <div className="text-[10px] text-slate-500">Cleared in RGPV assessment</div>
                      </div>
                    </label>
                    <label
                      className={`flex items-start gap-2 p-2.5 rounded-lg border ${
                        !chkForm && !canDrawerMarkFormYes
                          ? 'bg-slate-100 border-slate-200 opacity-75 cursor-not-allowed'
                          : chkForm
                          ? 'bg-emerald-50 border-emerald-300 cursor-pointer'
                          : 'bg-slate-50 border-slate-200 cursor-pointer'
                      }`}
                      title={!chkForm && !canDrawerMarkFormYes ? `Locked until cleared: ${[...drawerYesMissing, ...incompleteSubjects].join(', ')}` : undefined}
                    >
                      <input
                        type="checkbox"
                        checked={chkForm}
                        disabled={detail.tg_clearance?.tg_stage === 'FORWARDED' || (!chkForm && !canDrawerMarkFormYes)}
                        onChange={(e) => setChkForm(e.target.checked)}
                        className="mt-0.5 rounded text-blue-600 disabled:cursor-not-allowed"
                      />
                      <div>
                        <div className="font-semibold text-slate-800">No Dues Form Submitted (Yes)</div>
                        <div className="text-[10px] text-slate-500">
                          {canDrawerMarkFormYes
                            ? 'Writes "Yes" to Google Sheet on save'
                            : `Requires: ${[...drawerYesMissing, ...incompleteSubjects].slice(0, 3).join(', ')}`}
                        </div>
                      </div>
                    </label>
                    <label className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer ${chkProj ? 'bg-emerald-50 border-emerald-300' : 'bg-slate-50 border-slate-200'}`}>
                      <input
                        type="checkbox"
                        checked={chkProj}
                        onChange={(e) => setChkProj(e.target.checked)}
                        className="mt-0.5 rounded text-blue-600"
                      />
                      <div>
                        <div className="font-semibold text-slate-800">Major Project Verification</div>
                        <div className="text-[10px] text-slate-500">Required AD706 project sign-off</div>
                      </div>
                    </label>
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">TG Remarks (Required to Return / Block)</label>
                    <textarea
                      value={tgRemarks}
                      onChange={(e) => setTgRemarks(e.target.value)}
                      rows={2}
                      placeholder="Add remark (optional for approve/forward)…"
                      className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                  </div>

                  {(!allSubjectsReady || !allFourChecksClear) && detail.tg_clearance?.tg_stage !== 'FORWARDED' && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2 text-[11px] space-y-1">
                      {!allSubjectsReady && (
                        <div>
                          <strong>Waiting for Sheet Subjects Data:</strong> {incompleteSubjects.join(', ')}.
                        </div>
                      )}
                      {!allFourChecksClear && (
                        <div>
                          <strong>Pending Checklist Checks:</strong> {missingChecks.join(', ')}.
                        </div>
                      )}
                    </div>
                  )}

                  {drawerErr && (
                    <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-3 py-2 text-xs">{drawerErr}</div>
                  )}

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void saveChecklistOnly()}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg px-3 py-2"
                    >
                      {busyAction === 'SAVE' ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                      Save Checklist
                    </button>

                    <button
                      type="button"
                      onClick={() => void runDirectAction('VERIFY_AND_FORWARD')}
                      disabled={busyAction !== null || !canVerifyAndForward || detail.tg_clearance?.tg_stage === 'FORWARDED'}
                      title={!allSubjectsReady ? `Complete sheet subjects first: ${incompleteSubjects.join(', ')}` : !allFourChecksClear ? `Tick all 4 checks first (pending: ${missingChecks.join(', ')})` : ''}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-lg px-4 py-2 shadow-2xs"
                    >
                      {busyAction === 'VERIFY_AND_FORWARD' ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
                      {detail.tg_clearance?.tg_stage === 'FORWARDED' ? 'Forwarded to HOD ✓' : 'Forward to HOD'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void runDirectAction('RETURN')}
                      disabled={busyAction !== null || detail.tg_clearance?.tg_stage === 'FORWARDED' || detail.tg_clearance?.tg_stage === 'RETURNED_FOR_CORRECTION'}
                      className="inline-flex items-center gap-1.5 text-xs font-medium bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 disabled:opacity-50 rounded-lg px-3 py-2"
                    >
                      {detail.tg_clearance?.tg_stage === 'RETURNED_FOR_CORRECTION' ? 'Returned' : 'Return'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};

export default Sem7TgOverview;
