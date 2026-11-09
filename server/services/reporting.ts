/**
 * Reporting read model — Phase 9.
 *
 * Every report figure is derived from central workflow tables. Missing rows are
 * surfaced honestly (PENDING / NOT_STARTED / MISSING); nothing is synthesised.
 * This module is read-only and never writes workflow state.
 */
import db from '../db/db.js';

export interface ActiveSession {
  id: string;
  session_name: string;
}

export interface StudentReportRow {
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
  subject_pending_verification: number;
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
  derived_status: 'CLEARED' | 'REJECTED' | 'RETURNED_FOR_CORRECTION' | 'BLOCKED' | 'IN_PROGRESS' | 'NOT_STARTED';
}

export interface SubjectReportRow {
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
}

export interface StudentReportSummary {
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

interface TgRow {
  erp_attendance_total: number | null;
  erp_attendance_present: number | null;
  erp_attendance_pct: string | number | null;
  fees_cleared: boolean | null;
  library_dues: string | number | null;
  hostel_dues: string | number | null;
  transport_dues: string | number | null;
  other_dues: string | number | null;
}

export async function getActiveSession(): Promise<ActiveSession | null> {
  const { rows } = await db.query(
    `SELECT id, session_name FROM academic_sessions WHERE is_active = TRUE LIMIT 1`
  );
  return (rows[0] as ActiveSession) ?? null;
}

function money(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isTgComplete(row: TgRow | null): boolean {
  if (!row) return false;
  return row.fees_cleared !== null
    && row.erp_attendance_total !== null && row.erp_attendance_present !== null
    && row.library_dues !== null && row.hostel_dues !== null
    && row.transport_dues !== null && row.other_dues !== null;
}

function tgDataStatus(row: TgRow | null): 'COMPLETE' | 'PARTIAL' | 'MISSING' {
  if (!row) return 'MISSING';
  return isTgComplete(row) ? 'COMPLETE' : 'PARTIAL';
}

function tgTotalDues(row: TgRow | null): number {
  if (!row) return 0;
  return money(row.library_dues) + money(row.hostel_dues)
    + money(row.transport_dues) + money(row.other_dues);
}

function effectivePct(row: TgRow | null): number | null {
  if (!row) return null;
  const total = num(row.erp_attendance_total);
  const present = num(row.erp_attendance_present);
  if (total !== null && total > 0 && present !== null) {
    return Math.round((present / total) * 10000) / 100;
  }
  return num(row.erp_attendance_pct);
}

function deriveStatus(
  hodStage: string,
  tgStage: string,
  hasTgRecord: boolean,
  subjectProgress: boolean
): StudentReportRow['derived_status'] {
  if (['APPROVED', 'FORM_FORWARDED', 'CERTIFICATE_ISSUED'].includes(hodStage)) return 'CLEARED';
  if (hodStage === 'REJECTED') return 'REJECTED';
  if (hodStage === 'RETURNED_FOR_CORRECTION') return 'RETURNED_FOR_CORRECTION';
  if (hodStage === 'BLOCKED' || tgStage === 'BLOCKED') return 'BLOCKED';
  if (hasTgRecord || tgStage !== 'NOT_STARTED' || subjectProgress) return 'IN_PROGRESS';
  return 'NOT_STARTED';
}

/**
 * One row per active student with all report dimensions resolved from the DB.
 * Student-level aggregation is done in SQL so the route can filter and paginate
 * without N+1 queries.
 */
export async function loadStudentReportRows(sessionId: string): Promise<StudentReportRow[]> {
  const { rows } = await db.query(
    `WITH subs AS (
       SELECT sc.student_id,
              count(*)::int AS subject_rows,
              count(*) FILTER (WHERE sc.faculty_stage IN ('VERIFIED','FORWARDED'))::int AS subject_cleared,
              count(*) FILTER (WHERE sc.faculty_stage = 'VERIFIED')::int AS subject_verified,
              count(*) FILTER (WHERE sc.faculty_stage = 'FORWARDED')::int AS subject_forwarded,
              count(*) FILTER (WHERE sc.faculty_stage = 'RETURNED_FOR_CORRECTION')::int AS subject_returned,
              count(*) FILTER (WHERE sc.faculty_stage = 'BLOCKED')::int AS subject_blocked,
              count(*) FILTER (WHERE sc.faculty_stage = 'PENDING_VERIFICATION')::int AS subject_pending_verification,
              count(*) FILTER (WHERE sc.stale_reason IS NOT NULL)::int AS subject_stale
         FROM subject_clearances sc
         JOIN students st ON st.id = sc.student_id
        WHERE st.session_id = $1 AND st.status = 'ACTIVE'
        GROUP BY sc.student_id
     ), elig AS (
       SELECT er.student_id,
              count(*)::int AS evaluated,
              count(*) FILTER (WHERE er.status = 'ELIGIBLE')::int AS eligible,
              count(*) FILTER (WHERE er.status = 'NOT_ELIGIBLE')::int AS not_eligible,
              count(*) FILTER (WHERE er.status = 'DATA_PENDING')::int AS eligibility_pending
         FROM eligibility_results er
         JOIN students st ON st.id = er.student_id
        WHERE st.session_id = $1 AND st.status = 'ACTIVE'
        GROUP BY er.student_id
     )
     SELECT st.id, st.enrollment_number, st.full_name, st.email,
            st.section_id, sec.name AS section_name, sem.name AS semester_name,
            tg.id AS tg_record_id,
            tg.erp_attendance_total, tg.erp_attendance_present, tg.erp_attendance_pct,
            tg.fees_cleared, tg.library_dues, tg.hostel_dues, tg.transport_dues, tg.other_dues,
            tc.tg_stage, tc.stale_reason AS tg_stale_reason,
            coalesce(ha.hod_stage, 'PENDING') AS hod_stage,
            ha.decided_at AS hod_decided_at, ha.remarks AS hod_remarks,
            coalesce(subs.subject_rows, 0)::int AS subject_rows,
            coalesce(subs.subject_cleared, 0)::int AS subject_cleared,
            coalesce(subs.subject_verified, 0)::int AS subject_verified,
            coalesce(subs.subject_forwarded, 0)::int AS subject_forwarded,
            coalesce(subs.subject_returned, 0)::int AS subject_returned,
            coalesce(subs.subject_blocked, 0)::int AS subject_blocked,
            coalesce(subs.subject_pending_verification, 0)::int AS subject_pending_verification,
            coalesce(subs.subject_stale, 0)::int AS subject_stale,
            coalesce(elig.evaluated, 0)::int AS evaluated,
            coalesce(elig.eligible, 0)::int AS eligible,
            coalesce(elig.not_eligible, 0)::int AS not_eligible,
            coalesce(elig.eligibility_pending, 0)::int AS eligibility_pending
       FROM students st
       JOIN sections sec ON sec.id = st.section_id
       LEFT JOIN semesters sem ON sem.id = st.semester_id
       LEFT JOIN tg_student_records tg ON tg.student_id = st.id AND tg.session_id = $1
       LEFT JOIN tg_clearances tc ON tc.student_id = st.id AND tc.session_id = $1
       LEFT JOIN hod_approvals ha ON ha.student_id = st.id AND ha.session_id = $1
       LEFT JOIN subs ON subs.student_id = st.id
       LEFT JOIN elig ON elig.student_id = st.id
      WHERE st.session_id = $1 AND st.status = 'ACTIVE'
      ORDER BY st.enrollment_number`,
    [sessionId]
  );

  return (rows as any[]).map((r) => {
    const tg: TgRow | null = r.tg_record_id
      ? {
          erp_attendance_total: num(r.erp_attendance_total),
          erp_attendance_present: num(r.erp_attendance_present),
          erp_attendance_pct: r.erp_attendance_pct,
          fees_cleared: r.fees_cleared,
          library_dues: r.library_dues,
          hostel_dues: r.hostel_dues,
          transport_dues: r.transport_dues,
          other_dues: r.other_dues,
        }
      : null;
    const subjectRows = Number(r.subject_rows ?? 0);
    const subjectCleared = Number(r.subject_cleared ?? 0);
    const evaluated = Number(r.evaluated ?? 0);
    const tgStage = String(r.tg_stage ?? 'NOT_STARTED');
    const hodStage = String(r.hod_stage ?? 'PENDING');

    return {
      id: r.id,
      enrollment_number: r.enrollment_number,
      full_name: r.full_name,
      email: r.email,
      section_id: r.section_id,
      section_name: r.section_name,
      semester_name: r.semester_name,
      tg_data_status: tgDataStatus(tg),
      fees_cleared: tg?.fees_cleared ?? null,
      total_dues: tgTotalDues(tg),
      effective_pct: effectivePct(tg),
      subject_rows: subjectRows,
      subject_cleared: subjectCleared,
      subject_pending: Math.max(0, subjectRows - subjectCleared),
      subject_verified: Number(r.subject_verified ?? 0),
      subject_forwarded: Number(r.subject_forwarded ?? 0),
      subject_returned: Number(r.subject_returned ?? 0),
      subject_blocked: Number(r.subject_blocked ?? 0),
      subject_stale: Number(r.subject_stale ?? 0),
      subject_pending_verification: Number(r.subject_pending_verification ?? 0),
      evaluated,
      eligible: Number(r.eligible ?? 0),
      not_eligible: Number(r.not_eligible ?? 0),
      eligibility_pending: Number(r.eligibility_pending ?? 0),
      not_evaluated: Math.max(0, subjectRows - evaluated),
      tg_stage: tgStage,
      tg_stale_reason: r.tg_stale_reason ?? null,
      hod_stage: hodStage,
      hod_decided_at: r.hod_decided_at ?? null,
      hod_remarks: r.hod_remarks ?? null,
      derived_status: deriveStatus(
        hodStage,
        tgStage,
        tg !== null,
        subjectCleared > 0
          || Number(r.subject_returned ?? 0) > 0
          || Number(r.subject_blocked ?? 0) > 0
          || Number(r.subject_pending_verification ?? 0) > 0
          || Number(r.subject_stale ?? 0) > 0
      ),
    };
  });
}

export function summarizeStudentRows(rows: StudentReportRow[]): StudentReportSummary {
  const total = rows.length;
  const subjectRows = rows.reduce((n, r) => n + r.subject_rows, 0);
  const subjectCleared = rows.reduce((n, r) => n + r.subject_cleared, 0);
  const cleared = rows.filter((r) => r.derived_status === 'CLEARED').length;

  return {
    total,
    cleared,
    rejected: rows.filter((r) => r.derived_status === 'REJECTED').length,
    returned: rows.filter((r) => r.derived_status === 'RETURNED_FOR_CORRECTION').length,
    blocked: rows.filter((r) => r.derived_status === 'BLOCKED').length,
    in_progress: rows.filter((r) => r.derived_status === 'IN_PROGRESS').length,
    not_started: rows.filter((r) => r.derived_status === 'NOT_STARTED').length,
    hod_pending: rows.filter((r) => r.hod_stage === 'PENDING').length,
    fees_cleared: rows.filter((r) => r.fees_cleared === true).length,
    fees_pending: rows.filter((r) => r.fees_cleared === false).length,
    fees_unknown: rows.filter((r) => r.fees_cleared === null).length,
    outstanding_students: rows.filter((r) => r.total_dues > 0).length,
    total_dues: Math.round(rows.reduce((n, r) => n + r.total_dues, 0) * 100) / 100,
    tg_complete: rows.filter((r) => r.tg_data_status === 'COMPLETE').length,
    tg_partial: rows.filter((r) => r.tg_data_status === 'PARTIAL').length,
    tg_missing: rows.filter((r) => r.tg_data_status === 'MISSING').length,
    subject_rows: subjectRows,
    subject_cleared: subjectCleared,
    subject_pending: Math.max(0, subjectRows - subjectCleared),
    subject_returned: rows.reduce((n, r) => n + r.subject_returned, 0),
    subject_blocked: rows.reduce((n, r) => n + r.subject_blocked, 0),
    subject_stale: rows.reduce((n, r) => n + r.subject_stale, 0),
    eligible: rows.reduce((n, r) => n + r.eligible, 0),
    not_eligible: rows.reduce((n, r) => n + r.not_eligible, 0),
    eligibility_pending: rows.reduce((n, r) => n + r.eligibility_pending, 0),
    not_evaluated: rows.reduce((n, r) => n + r.not_evaluated, 0),
    clearance_rate: total === 0 ? 0 : Math.round((cleared / total) * 10000) / 100,
    subject_clearance_rate: subjectRows === 0 ? 0 : Math.round((subjectCleared / subjectRows) * 10000) / 100,
  };
}

/** Per subject×section report rows with active-student denominators. */
export async function loadSubjectReportRows(sessionId: string): Promise<SubjectReportRow[]> {
  const { rows } = await db.query(
    `WITH sec_students AS (
       SELECT section_id, count(*)::int AS students
         FROM students
        WHERE session_id = $1 AND status = 'ACTIVE'
        GROUP BY section_id
     )
     SELECT s.id AS subject_id, s.code AS subject_code, s.name AS subject_name,
            sec.id AS section_id, sec.name AS section_name,
            coalesce(ss.students, 0)::int AS students,
            count(sc.id)::int AS rows,
            count(sc.id) FILTER (WHERE sc.faculty_stage IN ('NOT_STARTED','DATA_PENDING','DATA_AVAILABLE','PENDING_VERIFICATION'))::int AS pending,
            count(sc.id) FILTER (WHERE sc.faculty_stage IN ('VERIFIED','FORWARDED'))::int AS cleared,
            count(sc.id) FILTER (WHERE sc.faculty_stage = 'VERIFIED')::int AS verified,
            count(sc.id) FILTER (WHERE sc.faculty_stage = 'FORWARDED')::int AS forwarded,
            count(sc.id) FILTER (WHERE sc.faculty_stage = 'RETURNED_FOR_CORRECTION')::int AS returned,
            count(sc.id) FILTER (WHERE sc.faculty_stage = 'BLOCKED')::int AS blocked,
            count(sc.id) FILTER (WHERE sc.stale_reason IS NOT NULL)::int AS stale,
            count(er.id) FILTER (WHERE er.status = 'ELIGIBLE')::int AS eligible,
            count(er.id) FILTER (WHERE er.status = 'NOT_ELIGIBLE')::int AS not_eligible,
            count(er.id) FILTER (WHERE er.status = 'DATA_PENDING')::int AS eligibility_pending,
            (SELECT string_agg(DISTINCT u.full_name, ', ')
               FROM faculty_subject_assignments fsa
               JOIN faculty_profiles fp ON fp.id = fsa.faculty_id
               JOIN users u ON u.id = fp.user_id
              WHERE fsa.subject_id = s.id AND fsa.section_id = sec.id) AS faculty_names
       FROM subjects s
       JOIN sections sec ON sec.session_id = s.session_id AND sec.is_active
       JOIN sec_students ss ON ss.section_id = sec.id
       LEFT JOIN subject_clearances sc ON sc.subject_id = s.id AND sc.section_id = sec.id
       LEFT JOIN eligibility_results er ON er.student_id = sc.student_id AND er.subject_id = sc.subject_id
      WHERE s.session_id = $1 AND s.status = 'ACTIVE'
      GROUP BY s.id, s.code, s.name, sec.id, sec.name, ss.students
      ORDER BY s.code, sec.name`,
    [sessionId]
  );

  return (rows as any[]).map((r) => {
    const students = Number(r.students ?? 0);
    const rowCount = Number(r.rows ?? 0);
    return {
      subject_id: r.subject_id,
      subject_code: r.subject_code,
      subject_name: r.subject_name,
      section_id: r.section_id,
      section_name: r.section_name,
      students,
      rows: rowCount,
      not_started: Math.max(0, students - rowCount),
      cleared: Number(r.cleared ?? 0),
      verified: Number(r.verified ?? 0),
      forwarded: Number(r.forwarded ?? 0),
      pending: Number(r.pending ?? 0),
      returned: Number(r.returned ?? 0),
      blocked: Number(r.blocked ?? 0),
      stale: Number(r.stale ?? 0),
      eligible: Number(r.eligible ?? 0),
      not_eligible: Number(r.not_eligible ?? 0),
      eligibility_pending: Number(r.eligibility_pending ?? 0),
      faculty_names: r.faculty_names ?? null,
    };
  });
}

export interface SectionReportRow {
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

/** Section aggregates are grouped from the exact same student rows as the report. */
export function summarizeSections(rows: StudentReportRow[]): SectionReportRow[] {
  const groups = new Map<string, StudentReportRow[]>();
  for (const row of rows) {
    const list = groups.get(row.section_id) ?? [];
    list.push(row);
    groups.set(row.section_id, list);
  }

  return Array.from(groups.entries())
    .map(([sectionId, list]) => {
      const s = summarizeStudentRows(list);
      return {
        section_id: sectionId,
        section_name: list[0].section_name,
        students: s.total,
        cleared: s.cleared,
        rejected: s.rejected,
        returned: s.returned,
        blocked: s.blocked,
        hod_pending: s.hod_pending,
        in_progress: s.in_progress,
        not_started: s.not_started,
        outstanding_students: s.outstanding_students,
        total_dues: s.total_dues,
        fees_cleared: s.fees_cleared,
        subject_rows: s.subject_rows,
        subject_cleared: s.subject_cleared,
        subject_stale: s.subject_stale,
        clearance_rate: s.clearance_rate,
        subject_clearance_rate: s.subject_clearance_rate,
      };
    })
    .sort((a, b) => a.section_name.localeCompare(b.section_name));
}
