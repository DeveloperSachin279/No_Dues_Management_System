/**
 * TG (Teacher Guardian) workspace routes — Phase 5.
 * Read-only views over TG-owned overall data + academic clearance status.
 * Data entry remains Excel-first (`POST /api/excel/tg/upload`).
 * Authority is always resolved from tg_section_assignments / tg_student_assignments.
 */
import { Router, Response } from 'express';
import db from '../db/db.js';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth.js';
import { writeAudit } from '../services/auditService.js';
import { writeFormSubmittedToGoogleSheet, syncSemestersOnRead } from '../services/googleSheetsSync.js';
import {
  effectiveTotalDues,
  evaluateSem7TgSubjectStatus,
  getMinimumAttendancePct,
  getSem7MasterMissingPrerequisites,
  parseRemainingFeeAmount,
} from '../services/eligibilityEngine.js';

const router = Router();

async function activeSession(): Promise<string | null> {
  const { rows } = await db.query(`SELECT id FROM academic_sessions WHERE is_active = TRUE LIMIT 1`);
  return rows[0]?.id ?? null;
}

async function resolveTgAssignedSemesters(
  user: AuthenticatedRequest['user'],
  sessionId: string
): Promise<number[]> {
  if (!user) return [];
  if (user.roles.includes('HOD')) return [7, 5];
  if (!user.facultyProfileId) return [];
  const { rows } = await db.query<{ semester_number: number }>(
    `SELECT DISTINCT sem.semester_number
       FROM students st
       JOIN semesters sem ON sem.id = st.semester_id
      WHERE st.status = 'ACTIVE' AND st.session_id = $1
        AND (EXISTS (SELECT 1 FROM tg_section_assignments tsa
                      WHERE tsa.tg_id = $2 AND tsa.section_id = st.section_id AND tsa.session_id = $1)
          OR EXISTS (SELECT 1 FROM tg_student_assignments tga
                      WHERE tga.tg_id = $2 AND tga.student_id = st.id AND tga.session_id = $1))`,
    [sessionId, user.facultyProfileId]
  );
  return rows.map((r) => Number(r.semester_number)).filter((n) => Number.isFinite(n));
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Active students this TG may see. HOD gets the whole active session. */
function assignedStudentsSql(user: AuthenticatedRequest['user'], params: any[], sessionId: string): string {
  if (user!.roles.includes('HOD')) {
    params.push(sessionId);
    return `SELECT st.id, st.section_id
              FROM students st
             WHERE st.status = 'ACTIVE' AND st.session_id = $${params.length}`;
  }
  params.push(sessionId, user!.facultyProfileId);
  return `SELECT DISTINCT st.id, st.section_id
            FROM students st
           WHERE st.status = 'ACTIVE' AND st.session_id = $${params.length - 1}
             AND (EXISTS (SELECT 1 FROM tg_section_assignments tsa
                           WHERE tsa.tg_id = $${params.length}
                             AND tsa.section_id = st.section_id
                             AND tsa.session_id = $${params.length - 1})
               OR EXISTS (SELECT 1 FROM tg_student_assignments tga
                           WHERE tga.tg_id = $${params.length}
                             AND tga.student_id = st.id
                             AND tga.session_id = $${params.length - 1}))`;
}

async function canAccessStudent(user: AuthenticatedRequest['user'], studentId: string, sessionId: string): Promise<boolean> {
  if (!user) return false;
  if (user.roles.includes('HOD')) return true;
  if (!user.facultyProfileId) return false;
  const { rows } = await db.query(
    `SELECT 1
       FROM students st
      WHERE st.id = $1 AND st.status = 'ACTIVE' AND st.session_id = $2
        AND (EXISTS (SELECT 1 FROM tg_section_assignments tsa
                      WHERE tsa.tg_id = $3 AND tsa.section_id = st.section_id AND tsa.session_id = $2)
          OR EXISTS (SELECT 1 FROM tg_student_assignments tga
                      WHERE tga.tg_id = $3 AND tga.student_id = st.id AND tga.session_id = $2))
      LIMIT 1`,
    [studentId, sessionId, user.facultyProfileId]
  );
  return rows.length > 0;
}

interface TgRecordRow {
  id: string;
  student_id: string;
  erp_attendance_total: number | null;
  erp_attendance_present: number | null;
  erp_attendance_pct: string | number | null;
  fees_cleared: boolean | null;
  library_dues: string | number | null;
  hostel_dues: string | number | null;
  transport_dues: string | number | null;
  other_dues: string | number | null;
  certificates_verified?: boolean | null;
  project_verified?: boolean | null;
  pua_cleared?: boolean | null;
  form_submitted?: boolean | null;
  sheet_data?: any;
  tg_remarks: string | null;
  source_import_id: string | null;
  updated_at: string;
}

function money(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function effectivePct(row: TgRecordRow | undefined): number | null {
  if (!row) return null;
  const total = row.erp_attendance_total === null ? null : Number(row.erp_attendance_total);
  const present = row.erp_attendance_present === null ? null : Number(row.erp_attendance_present);
  if (total !== null && total > 0 && present !== null) return Math.round((present / total) * 10000) / 100;
  if (row.erp_attendance_pct === null || row.erp_attendance_pct === undefined) return null;
  return Number(row.erp_attendance_pct);
}

function dataStatus(row: TgRecordRow | undefined): 'MISSING' | 'PARTIAL' | 'COMPLETE' {
  if (!row) return 'MISSING';
  const hasAtt =
    row.erp_attendance_pct !== null ||
    (row.erp_attendance_total !== null && row.erp_attendance_present !== null);
  const complete =
    row.fees_cleared !== null &&
    hasAtt &&
    row.library_dues !== null && row.hostel_dues !== null &&
    row.transport_dues !== null && row.other_dues !== null;
  return complete ? 'COMPLETE' : 'PARTIAL';
}

// ---------------------------------------------------------------- overview ---
router.get('/overview', requireAuth, requireRole('TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const sessionId = await activeSession();
      if (!sessionId) { res.status(400).json({ error: 'No active academic session.' }); return; }
      const isHod = req.user!.roles.includes('HOD');
      const tgSemesters = await resolveTgAssignedSemesters(req.user, sessionId);
      await syncSemestersOnRead(tgSemesters, req.query.refresh === '1', 'tg_overview');
      const aParams: any[] = [];
      const assigned = assignedStudentsSql(req.user, aParams, sessionId);
      const assignedParams = [...aParams];

      const { rows: aggregates } = await db.query(
        `WITH assigned AS (${assigned})
         SELECT count(*)::int AS total,
                count(tg.id)::int AS entered,
                count(*) FILTER (WHERE tg.id IS NOT NULL
                  AND tg.fees_cleared IS NOT NULL
                  AND (tg.erp_attendance_pct IS NOT NULL OR (tg.erp_attendance_total IS NOT NULL AND tg.erp_attendance_present IS NOT NULL))
                  AND tg.library_dues IS NOT NULL AND tg.hostel_dues IS NOT NULL
                  AND tg.transport_dues IS NOT NULL AND tg.other_dues IS NOT NULL)::int AS complete,
                count(*) FILTER (WHERE tg.id IS NOT NULL
                  AND NOT (tg.fees_cleared IS NOT NULL
                  AND (tg.erp_attendance_pct IS NOT NULL OR (tg.erp_attendance_total IS NOT NULL AND tg.erp_attendance_present IS NOT NULL))
                  AND tg.library_dues IS NOT NULL AND tg.hostel_dues IS NOT NULL
                  AND tg.transport_dues IS NOT NULL AND tg.other_dues IS NOT NULL))::int AS partial,
                count(*) FILTER (WHERE tg.id IS NULL)::int AS missing,
                count(*) FILTER (WHERE tg.fees_cleared = TRUE)::int AS fees_cleared,
                count(*) FILTER (WHERE tg.pua_cleared = TRUE)::int AS pua_cleared,
                count(*) FILTER (WHERE tg.form_submitted = TRUE)::int AS form_submitted,
                count(*) FILTER (WHERE tg.certificates_verified = TRUE)::int AS certificates_verified,
                count(*) FILTER (WHERE tg.project_verified = TRUE)::int AS project_verified,
                count(*) FILTER (WHERE (coalesce(tg.library_dues,0) + coalesce(tg.hostel_dues,0)
                                      + coalesce(tg.transport_dues,0) + coalesce(tg.other_dues,0)) > 0)::int AS outstanding,
                coalesce(sum(coalesce(tg.library_dues,0) + coalesce(tg.hostel_dues,0)
                           + coalesce(tg.transport_dues,0) + coalesce(tg.other_dues,0)),0)::numeric AS total_dues,
                round(avg(tg.erp_attendance_pct) FILTER (WHERE tg.erp_attendance_pct IS NOT NULL), 2) AS avg_erp_pct,
                round(avg(tg.erp_attendance_present) FILTER (WHERE tg.erp_attendance_present IS NOT NULL), 1) AS avg_erp_present,
                round(avg(tg.erp_attendance_total) FILTER (WHERE tg.erp_attendance_total IS NOT NULL), 0) AS avg_erp_total,
                count(*) FILTER (WHERE tg.tg_remarks IS NOT NULL AND btrim(tg.tg_remarks) <> '')::int AS with_remarks
           FROM assigned a
           LEFT JOIN tg_student_records tg ON tg.student_id = a.id AND tg.session_id = $1`,
        assignedParams
      );

      const { rows: tgStages } = await db.query(
        `WITH assigned AS (${assigned})
         SELECT tc.tg_stage, count(*)::int AS n
           FROM tg_clearances tc
           JOIN assigned a ON a.id = tc.student_id
          WHERE tc.session_id = $1
          GROUP BY tc.tg_stage`,
        assignedParams
      );

      const { rows: facultyStages } = await db.query(
        `WITH assigned AS (${assigned})
         SELECT sc.faculty_stage, count(*)::int AS n
           FROM subject_clearances sc
           JOIN assigned a ON a.id = sc.student_id
          GROUP BY sc.faculty_stage`,
        assignedParams
      );

      const { rows: sections } = await db.query(
        `WITH assigned AS (${assigned})
         SELECT sec.id, sec.name, sem.semester_number, sem.name AS semester_name,
                count(DISTINCT a.id)::int AS students,
                count(DISTINCT tg.student_id)::int AS entered
           FROM assigned a
           JOIN sections sec ON sec.id = a.section_id
           JOIN semesters sem ON sem.id = sec.semester_id
           LEFT JOIN tg_student_records tg ON tg.student_id = a.id AND tg.session_id = $1
          GROUP BY sec.id, sec.name, sem.semester_number, sem.name
          ORDER BY sem.semester_number, sec.name`,
        assignedParams
      );

      const { rows: subjectOverview } = await db.query(
        `WITH assigned AS (${assigned})
         SELECT s.id AS subject_id, s.code AS subject_code, s.name AS subject_name, s.credits,
                st.section_id, sec.name AS section_name, sem.semester_number,
                count(DISTINCT st.id)::int AS students,
                count(DISTINCT CASE
                  WHEN sem.semester_number = 7 THEN (
                    CASE
                      WHEN (upper(s.code) = 'AD706' OR s.name ~* 'project' OR COALESCE((ssr.sheet_data->>'is_major_project')::boolean, false))
                        THEN CASE WHEN NULLIF(trim(ssr.sheet_data->>'final_submit'), '') IS NOT NULL THEN st.id END
                      ELSE CASE
                        WHEN COALESCE((ssr.sheet_data->>'assignments_completed')::int, 0) >= 5
                         AND COALESCE((ssr.sheet_data->>'lab_completed')::int, 0) >= 10
                         AND (
                           SELECT count(*)
                             FROM jsonb_array_elements(COALESCE(ssr.sheet_data->'additional_assessment'->'units', '[]'::jsonb)) u
                            WHERE NULLIF(u->>'marks', '') IS NOT NULL AND (u->>'marks')::numeric > 0
                         ) >= 5
                        THEN st.id
                      END
                    END
                  )
                  ELSE CASE WHEN er.status = 'ELIGIBLE' THEN er.student_id END
                END)::int AS eligible_count,
                count(DISTINCT CASE
                  WHEN sem.semester_number = 7 THEN NULL
                  ELSE CASE WHEN er.status = 'NOT_ELIGIBLE' THEN er.student_id END
                END)::int AS not_eligible_count,
                count(DISTINCT sc.student_id) FILTER (WHERE sc.faculty_stage IN ('VERIFIED','FORWARDED'))::int AS verified_count,
                round(avg(ssr.mst_best_marks) FILTER (WHERE ssr.mst_best_marks IS NOT NULL), 2) AS avg_mst,
                round(avg(ssr.attendance_pct) FILTER (WHERE ssr.attendance_pct IS NOT NULL), 1) AS avg_att_pct
           FROM assigned a
           JOIN students st ON st.id = a.id
           JOIN sections sec ON sec.id = st.section_id
           JOIN semesters sem ON sem.id = st.semester_id
           JOIN subjects s ON s.semester_id = st.semester_id AND s.session_id = st.session_id AND s.status = 'ACTIVE'
           LEFT JOIN eligibility_results er ON er.student_id = st.id AND er.subject_id = s.id
           LEFT JOIN subject_clearances sc ON sc.student_id = st.id AND sc.subject_id = s.id
           LEFT JOIN student_subject_records ssr ON ssr.student_id = st.id AND ssr.subject_id = s.id
          GROUP BY s.id, s.code, s.name, s.credits, st.section_id, sec.name, sem.semester_number
          ORDER BY sem.semester_number, s.code, sec.name`,
        assignedParams
      );

      const { rows: syncSetting } = await db.query(
        `SELECT value FROM system_settings WHERE key = 'google_sheet_sync_state'`
      );
      const syncCfg = (syncSetting[0]?.value && typeof syncSetting[0].value === 'object') ? syncSetting[0].value : {};

      let explicitStudents = 0;
      if (!isHod) {
        const r = await db.query(
          `SELECT count(*)::int AS n FROM tg_student_assignments WHERE tg_id = $1 AND session_id = $2`,
          [req.user!.facultyProfileId, sessionId]
        );
        explicitStudents = r.rows[0]?.n ?? 0;
      }

      const agg = aggregates[0] ?? {};
      const stageMap: Record<string, number> = { NOT_STARTED: Number(agg.total ?? 0) };
      for (const row of tgStages as any[]) {
        stageMap[row.tg_stage] = Number(row.n);
        if (row.tg_stage !== 'NOT_STARTED') stageMap.NOT_STARTED -= Number(row.n);
      }
      const facultyMap: Record<string, number> = {};
      for (const row of facultyStages as any[]) facultyMap[row.faculty_stage] = Number(row.n);

      const semesters = [...new Set((sections as any[]).map((s) => Number(s.semester_number)).filter(Boolean))].sort();

      res.json({
        session_id: sessionId,
        semesters,
        sections,
        subjects: subjectOverview,
        min_attendance_pct: await getMinimumAttendancePct(),
        sync_state: {
          sem7Url: syncCfg.sem7Url || null,
          sem7LastSyncedAt: syncCfg.sem7LastSyncedAt || null,
          lastSyncedAt: syncCfg.lastSyncedAt || null,
        },
        explicit_students: explicitStudents,
        totals: {
          students: Number(agg.total ?? 0),
          data_complete: Number(agg.complete ?? 0),
          data_partial: Number(agg.partial ?? 0),
          data_missing: Number(agg.missing ?? 0),
          data_entered: Number(agg.entered ?? 0),
          fees_cleared: Number(agg.fees_cleared ?? 0),
          pua_cleared: Number(agg.pua_cleared ?? 0),
          form_submitted: Number(agg.form_submitted ?? 0),
          certificates_verified: Number(agg.certificates_verified ?? 0),
          project_verified: Number(agg.project_verified ?? 0),
          outstanding: Number(agg.outstanding ?? 0),
          total_dues: Number(agg.total_dues ?? 0),
          avg_erp_pct: agg.avg_erp_pct === null || agg.avg_erp_pct === undefined ? null : Number(agg.avg_erp_pct),
          avg_erp_present: agg.avg_erp_present === null || agg.avg_erp_present === undefined ? null : Number(agg.avg_erp_present),
          avg_erp_total: agg.avg_erp_total === null || agg.avg_erp_total === undefined ? null : Number(agg.avg_erp_total),
          with_remarks: Number(agg.with_remarks ?? 0),
          tg_stages: stageMap,
          faculty_stages: facultyMap,
        },
      });
    } catch (err) { next(err); }
  });

// ------------------------------------------------------------------ roster ---
router.get('/students', requireAuth, requireRole('TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const sessionId = await activeSession();
      if (!sessionId) { res.status(400).json({ error: 'No active academic session.' }); return; }
      const tgSemesters = await resolveTgAssignedSemesters(req.user, sessionId);
      await syncSemestersOnRead(tgSemesters, req.query.refresh === '1', 'tg_students');
      const aParams: any[] = [];
      const assigned = assignedStudentsSql(req.user, aParams, sessionId);
      aParams.push(sessionId);

      const { rows } = await db.query(
        `WITH assigned AS (${assigned})
         SELECT st.id, st.enrollment_number, st.full_name,
                sec.id AS section_id, sec.name AS section_name,
                sem.semester_number, sem.name AS semester_name,
                tg.id AS tg_record_id, tg.erp_attendance_total, tg.erp_attendance_present,
                tg.erp_attendance_pct, tg.fees_cleared, tg.library_dues, tg.hostel_dues,
                tg.transport_dues, tg.other_dues, tg.certificates_verified, tg.project_verified,
                tg.pua_cleared, tg.form_submitted, tg.sheet_data,
                tg.tg_remarks, tg.updated_at AS tg_updated_at,
                tc.tg_stage, tc.stale_reason AS tg_stale_reason,
                (SELECT count(*)::int FROM subjects s WHERE s.semester_id = st.semester_id AND s.session_id = st.session_id AND s.status = 'ACTIVE') AS total_subjects,
                (SELECT count(*)::int
                   FROM subjects s
                   LEFT JOIN subject_clearances sc ON sc.student_id = st.id AND sc.subject_id = s.id
                   LEFT JOIN eligibility_results er ON er.student_id = st.id AND er.subject_id = s.id
                  WHERE s.semester_id = st.semester_id AND s.session_id = st.session_id AND s.status = 'ACTIVE'
                    AND (
                      sc.faculty_stage IN ('VERIFIED', 'FORWARDED')
                      OR (sem.semester_number = 7 AND er.status = 'ELIGIBLE')
                    )) AS cleared_subjects
           FROM assigned a
           JOIN students st ON st.id = a.id
           JOIN sections sec ON sec.id = st.section_id
           LEFT JOIN semesters sem ON sem.id = st.semester_id
           LEFT JOIN tg_student_records tg ON tg.student_id = st.id AND tg.session_id = $${aParams.length}
           LEFT JOIN tg_clearances tc ON tc.student_id = st.id AND tc.session_id = $${aParams.length}
          ORDER BY st.enrollment_number`,
        aParams
      );

      const { rows: sem7SubRows } = tgSemesters.includes(7)
        ? await db.query(
            `WITH assigned AS (${assigned})
             SELECT st.id AS student_id, s.code AS subject_code, s.name AS subject_name, ssr.sheet_data
               FROM assigned a
               JOIN students st ON st.id = a.id
               JOIN semesters sem ON sem.id = st.semester_id AND sem.semester_number = 7
               JOIN subjects s ON s.semester_id = st.semester_id AND s.session_id = st.session_id AND s.status = 'ACTIVE'
               LEFT JOIN student_subject_records ssr ON ssr.student_id = st.id AND ssr.subject_id = s.id`,
            aParams.slice(0, aParams.length - 1)
          )
        : { rows: [] as any[] };

      const sem7ByStudent = new Map<string, any>();
      for (const sr of sem7SubRows as any[]) {
        const sid = String(sr.student_id);
        let bucket = sem7ByStudent.get(sid);
        if (!bucket) {
          bucket = {
            AD701: { cleared: false, assignments: 0, labs: 0, additional: 0, missing: ['No Data'] },
            AD702: { cleared: false, assignments: 0, labs: 0, additional: 0, missing: ['No Data'] },
            AD703: { cleared: false, assignments: 0, labs: 0, additional: 0, missing: ['No Data'] },
            AD706: { cleared: false, submit_text: null, att_pa: null },
          };
          sem7ByStudent.set(sid, bucket);
        }
        const evalRes = evaluateSem7TgSubjectStatus(sr.subject_code, sr.subject_name, sr.sheet_data);
        const code = String(sr.subject_code || '').toUpperCase();
        if (evalRes.isProject || code === 'AD706') {
          bucket.AD706 = {
            cleared: evalRes.cleared,
            submit_text: evalRes.finalSubmit,
            att_pa: evalRes.attPa,
          };
        } else if (code === 'AD701' || code === 'AD702' || code === 'AD703') {
          bucket[code] = {
            cleared: evalRes.cleared,
            assignments: evalRes.assignmentsCompleted,
            labs: evalRes.labsCompleted,
            additional: evalRes.additionalCompleted,
            missing: evalRes.missingReasons,
          };
        }
      }

      let students = (rows as any[]).map((r) => {
        const tgRow: TgRecordRow | undefined = r.tg_record_id ? {
          id: r.tg_record_id,
          student_id: r.id,
          erp_attendance_total: r.erp_attendance_total === null ? null : Number(r.erp_attendance_total),
          erp_attendance_present: r.erp_attendance_present === null ? null : Number(r.erp_attendance_present),
          erp_attendance_pct: r.erp_attendance_pct,
          fees_cleared: r.fees_cleared,
          library_dues: r.library_dues,
          hostel_dues: r.hostel_dues,
          transport_dues: r.transport_dues,
          other_dues: r.other_dues,
          certificates_verified: r.certificates_verified,
          project_verified: r.project_verified,
          pua_cleared: r.pua_cleared,
          form_submitted: r.form_submitted,
          sheet_data: r.sheet_data ?? null,
          tg_remarks: r.tg_remarks,
          source_import_id: null,
          updated_at: r.tg_updated_at,
        } : undefined;
        const totalDues = effectiveTotalDues(tgRow);
        const sem7Bucket = sem7ByStudent.get(String(r.id));
        const sem7Subjects = sem7Bucket
          ? {
              ...sem7Bucket,
              core_all_cleared: Boolean(
                sem7Bucket.AD701?.cleared && sem7Bucket.AD702?.cleared && sem7Bucket.AD703?.cleared
              ),
              all_four_cleared: Boolean(
                sem7Bucket.AD701?.cleared &&
                sem7Bucket.AD702?.cleared &&
                sem7Bucket.AD703?.cleared &&
                sem7Bucket.AD706?.cleared
              ),
            }
          : undefined;
        const totalSubs = Number(r.total_subjects || 0);
        const semNum = r.semester_number !== null && r.semester_number !== undefined ? Number(r.semester_number) : null;
        const clearedSubs = semNum === 7 && sem7Subjects
          ? [sem7Bucket.AD701, sem7Bucket.AD702, sem7Bucket.AD703, sem7Bucket.AD706].filter((x) => x?.cleared).length
          : Number(r.cleared_subjects || 0);
        return {
          id: r.id,
          enrollment_number: r.enrollment_number,
          full_name: r.full_name,
          section_id: r.section_id,
          section_name: r.section_name,
          semester_number: semNum,
          semester_name: r.semester_name ?? null,
          erp_attendance_total: tgRow?.erp_attendance_total ?? null,
          erp_attendance_present: tgRow?.erp_attendance_present ?? null,
          erp_attendance_pct: effectivePct(tgRow),
          fees_cleared: tgRow?.fees_cleared ?? null,
          library_dues: tgRow ? money(tgRow.library_dues) : null,
          hostel_dues: tgRow ? money(tgRow.hostel_dues) : null,
          transport_dues: tgRow ? money(tgRow.transport_dues) : null,
          other_dues: tgRow ? money(tgRow.other_dues) : null,
          total_dues: totalDues,
          certificates_verified: !!r.certificates_verified,
          project_verified: !!r.project_verified,
          pua_cleared: r.pua_cleared === null || r.pua_cleared === undefined ? null : !!r.pua_cleared,
          form_submitted: r.form_submitted === null || r.form_submitted === undefined ? null : !!r.form_submitted,
          sheet_data: r.sheet_data ?? null,
          sem7_subjects: sem7Subjects,
          total_subjects: totalSubs,
          cleared_subjects: clearedSubs,
          all_subjects_cleared: totalSubs > 0 && clearedSubs >= totalSubs,
          tg_remarks: tgRow?.tg_remarks ?? null,
          data_status: dataStatus(tgRow),
          tg_stage: r.tg_stage ?? 'NOT_STARTED',
          tg_stale_reason: r.tg_stale_reason ?? null,
          updated_at: tgRow?.updated_at ?? null,
        };
      });

      const term = String(req.query.q || '').trim().toLowerCase();
      if (term) {
        students = students.filter(
          (s) => s.enrollment_number.toLowerCase().includes(term) || s.full_name.toLowerCase().includes(term)
        );
      }
      const dataFilter = String(req.query.data || '').toUpperCase();
      if (['COMPLETE', 'PARTIAL', 'MISSING'].includes(dataFilter)) {
        students = students.filter((s) => s.data_status === dataFilter);
      }
      const duesFilter = String(req.query.dues || '').toUpperCase();
      if (duesFilter === 'OUTSTANDING') students = students.filter((s) => s.total_dues > 0);
      if (duesFilter === 'CLEARED') students = students.filter((s) => s.total_dues === 0 && s.fees_cleared === true);

      const all = (rows as any[]).map((r) => {
        const tgRow: TgRecordRow | undefined = r.tg_record_id ? { ...r, student_id: r.id } : undefined;
        const totalDues = effectiveTotalDues(tgRow);
        return { data_status: dataStatus(tgRow), total_dues: totalDues, fees_cleared: r.fees_cleared };
      });

      res.json({
        students,
        min_attendance_pct: await getMinimumAttendancePct(),
        summary: {
          total: all.length,
          complete: all.filter((s) => s.data_status === 'COMPLETE').length,
          partial: all.filter((s) => s.data_status === 'PARTIAL').length,
          missing: all.filter((s) => s.data_status === 'MISSING').length,
          outstanding: all.filter((s) => s.total_dues > 0).length,
          fees_cleared: all.filter((s) => s.fees_cleared === true).length,
        },
      });
    } catch (err) { next(err); }
  });

// ----------------------------------------------------------- student detail ---
router.get('/students/:studentId', requireAuth, requireRole('TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const studentId = String(req.params.studentId);
      if (!isUuid(studentId)) { res.status(400).json({ error: 'Invalid student id.' }); return; }
      const sessionId = await activeSession();
      if (!sessionId) { res.status(400).json({ error: 'No active academic session.' }); return; }
      if (!(await canAccessStudent(req.user, studentId, sessionId))) {
        res.status(403).json({ error: 'This student is not in your TG assignment.' });
        return;
      }

      const { rows: studentRows } = await db.query(
        `SELECT st.id, st.enrollment_number, st.full_name, st.email,
                sec.id AS section_id, sec.name AS section_name,
                sem.semester_number, sem.name AS semester_name, sess.session_name
           FROM students st
           LEFT JOIN sections sec ON sec.id = st.section_id
           LEFT JOIN semesters sem ON sem.id = st.semester_id
           LEFT JOIN academic_sessions sess ON sess.id = st.session_id
          WHERE st.id = $1`,
        [studentId]
      );
      const student = studentRows[0];
      if (!student) { res.status(404).json({ error: 'Student not found.' }); return; }

      await syncSemestersOnRead(
        [Number(student.semester_number)],
        req.query.refresh === '1',
        'tg_student_detail'
      );

      const [tgRecord, tgClearance, subjects] = await Promise.all([
        db.query(
          `SELECT erp_attendance_total, erp_attendance_present, erp_attendance_pct,
                  fees_cleared, library_dues, hostel_dues, transport_dues, other_dues,
                  certificates_verified, project_verified,
                  pua_cleared, form_submitted, sheet_data,
                  tg_remarks, source_import_id, updated_at
             FROM tg_student_records WHERE student_id = $1 AND session_id = $2`,
          [studentId, sessionId]
        ),
        db.query(
          `SELECT tg_stage, verified_at, remarks, stale_reason, updated_at
             FROM tg_clearances WHERE student_id = $1 AND session_id = $2`,
          [studentId, sessionId]
        ),
        db.query(
          `SELECT s.id AS subject_id, s.code AS subject_code, s.name AS subject_name,
                  coalesce(sc.faculty_stage, 'NOT_STARTED') AS faculty_stage,
                  sc.verified_at, sc.stale_reason, sc.remarks,
                  er.status AS eligibility_status, er.attendance_pct, er.mst_final_marks,
                  er.assignments_completed, er.assignments_required, ssr.sheet_data,
                  (SELECT string_agg(DISTINCT u.full_name, ', ')
                     FROM faculty_subject_assignments fsa
                     JOIN faculty_profiles fp ON fp.id=fsa.faculty_id
                     JOIN users u ON u.id=fp.user_id
                    WHERE fsa.subject_id=s.id AND fsa.section_id=st.section_id) AS faculty_names
             FROM students st
             JOIN subjects s ON s.semester_id = st.semester_id AND s.session_id = st.session_id AND s.status = 'ACTIVE'
             LEFT JOIN subject_clearances sc ON sc.student_id = st.id AND sc.subject_id = s.id
             LEFT JOIN eligibility_results er ON er.student_id = st.id AND er.subject_id = s.id
             LEFT JOIN student_subject_records ssr ON ssr.student_id = st.id AND ssr.subject_id = s.id
            WHERE st.id = $1
            ORDER BY s.code`,
          [studentId]
        ),
      ]);

      const record = tgRecord.rows[0];
      const totalDues = effectiveTotalDues(record);
      const isSem7 = Number(student.semester_number) === 7;
      const enrichedSubjects = (subjects.rows as any[]).map((sub) => {
        if (!isSem7) return sub;
        const evalRes = evaluateSem7TgSubjectStatus(sub.subject_code, sub.subject_name, sub.sheet_data);
        return {
          ...sub,
          sem7_tg_cleared: evalRes.cleared,
          sem7_assignments_completed: evalRes.assignmentsCompleted,
          sem7_assignments_required: evalRes.assignmentsRequired,
          sem7_labs_completed: evalRes.labsCompleted,
          sem7_labs_required: evalRes.labsRequired,
          sem7_additional_completed: evalRes.additionalCompleted,
          sem7_additional_required: evalRes.additionalRequired,
          sem7_missing_reasons: evalRes.missingReasons,
        };
      });
      const clearedSubjects = isSem7
        ? enrichedSubjects.filter((s: any) => s.sem7_tg_cleared).length
        : enrichedSubjects.filter((s: any) => ['VERIFIED', 'FORWARDED'].includes(s.faculty_stage)).length;
      const allSubjectsCleared = enrichedSubjects.length > 0 && clearedSubjects === enrichedSubjects.length;

      res.json({
        student,
        tg_record: record
          ? { ...record, effective_pct: effectivePct(record as TgRecordRow), total_dues: totalDues, data_status: dataStatus(record as TgRecordRow) }
          : null,
        tg_clearance: tgClearance.rows[0] ?? { tg_stage: 'NOT_STARTED' },
        subjects: enrichedSubjects,
        summary: {
          subjects_total: enrichedSubjects.length,
          subjects_cleared: clearedSubjects,
          all_subjects_cleared: allSubjectsCleared,
          faculty_forwarded: enrichedSubjects.filter((s: any) => s.faculty_stage === 'FORWARDED').length,
          faculty_verified: enrichedSubjects.filter((s: any) => s.faculty_stage === 'VERIFIED').length,
          subject_stale: enrichedSubjects.filter((s: any) => s.stale_reason).length,
          eligible: enrichedSubjects.filter((s: any) => s.eligibility_status === 'ELIGIBLE').length,
          not_eligible: enrichedSubjects.filter((s: any) => s.eligibility_status === 'NOT_ELIGIBLE').length,
          data_pending: enrichedSubjects.filter((s: any) => s.eligibility_status === 'DATA_PENDING').length,
          not_evaluated: enrichedSubjects.filter((s: any) => !s.eligibility_status).length,
        },
      });
    } catch (err) { next(err); }
  });

// ---------------------------------------------------- TG checklist update ---
router.post('/students/:studentId/checklist', requireAuth, requireRole('TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const studentId = String(req.params.studentId);
      if (!isUuid(studentId)) { res.status(400).json({ error: 'Invalid student id.' }); return; }
      const sessionId = await activeSession();
      if (!sessionId) { res.status(400).json({ error: 'No active academic session.' }); return; }
      if (!(await canAccessStudent(req.user, studentId, sessionId))) {
        res.status(403).json({ error: 'This student is not in your TG assignment.' });
        return;
      }

      const {
        certificates_verified,
        project_verified,
        pua_cleared,
        form_submitted,
        fees_cleared,
        dues_cleared,
        erp_attendance_pct,
        erp_attendance_present,
        erp_attendance_total,
        tg_remarks,
      } = req.body ?? {};

      const { rows: stuMeta } = await db.query(
        `SELECT st.enrollment_number,
                st.semester_id,
                COALESCE(sem.semester_number, 5)::int AS semester_number,
                tg.form_submitted AS prev_form_submitted,
                tg.fees_cleared AS prev_fees_cleared,
                tg.pua_cleared AS prev_pua_cleared,
                tg.erp_attendance_pct AS prev_att_pct,
                tg.erp_attendance_present AS prev_att_present,
                tg.erp_attendance_total AS prev_att_total,
                tg.library_dues AS prev_lib_dues,
                tg.hostel_dues AS prev_hos_dues,
                tg.transport_dues AS prev_trn_dues,
                tg.other_dues AS prev_oth_dues,
                tg.sheet_data AS prev_sheet_data,
                tg.sheet_data->>'form_submitted_raw' AS prev_form_raw,
                tg.sheet_data->>'fee_raw' AS prev_fee_raw
           FROM students st
           LEFT JOIN semesters sem ON sem.id = st.semester_id
           LEFT JOIN tg_student_records tg ON tg.student_id = st.id AND tg.session_id = $2
          WHERE st.id = $1`,
        [studentId, sessionId]
      );
      const studentInfo = stuMeta[0];

      const libraryDues = dues_cleared ? 0 : undefined;
      const hostelDues = dues_cleared ? 0 : undefined;
      const transportDues = dues_cleared ? 0 : undefined;
      const sheetFeeDue = fees_cleared === false ? parseRemainingFeeAmount(studentInfo?.prev_fee_raw) : 0;
      const otherDues = dues_cleared ? 0 : (fees_cleared === false && sheetFeeDue > 0 ? sheetFeeDue : undefined);

      // Sem 7: "No Dues Form = Yes" unlocks ONLY after Fee Nil, Attendance >= criteria,
      // PUA Cleared, Internship recorded, and all Sem 7 subjects (AD701..AD703 + AD706) are complete
      if (Number(studentInfo?.semester_number) === 7 && form_submitted === true) {
        const [{ rows: sem7SubRows }, minAttPct] = await Promise.all([
          db.query(
            `SELECT s.code, s.name, ssr.sheet_data
               FROM subjects s
               LEFT JOIN student_subject_records ssr ON ssr.student_id = $1 AND ssr.subject_id = s.id
              WHERE s.session_id = $2 AND s.semester_id = $3 AND s.status = 'ACTIVE'
              ORDER BY s.code`,
            [studentId, sessionId, studentInfo.semester_id]
          ),
          getMinimumAttendancePct(),
        ]);

        const effectiveRecord = {
          fees_cleared: typeof fees_cleared === 'boolean' ? fees_cleared : studentInfo.prev_fees_cleared,
          pua_cleared: typeof pua_cleared === 'boolean' ? pua_cleared : studentInfo.prev_pua_cleared,
          erp_attendance_pct: erp_attendance_pct ?? studentInfo.prev_att_pct,
          erp_attendance_present: erp_attendance_present ?? studentInfo.prev_att_present,
          erp_attendance_total: erp_attendance_total ?? studentInfo.prev_att_total,
          library_dues: libraryDues !== undefined ? libraryDues : studentInfo.prev_lib_dues,
          hostel_dues: hostelDues !== undefined ? hostelDues : studentInfo.prev_hos_dues,
          transport_dues: transportDues !== undefined ? transportDues : studentInfo.prev_trn_dues,
          other_dues: otherDues !== undefined ? otherDues : studentInfo.prev_oth_dues,
          sheet_data: studentInfo.prev_sheet_data,
        };

        const missingPrereqs = getSem7MasterMissingPrerequisites(effectiveRecord, sem7SubRows as any[], minAttPct);
        if (missingPrereqs.length > 0) {
          res.status(409).json({
            code: 'SEM7_PREREQUISITES_INCOMPLETE',
            error: `Cannot mark No Dues Form "Yes" until all requirements are cleared: ${missingPrereqs.join('; ')}.`,
          });
          return;
        }
      }

      const { rows } = await db.query(
        `INSERT INTO tg_student_records (
           student_id, session_id,
           certificates_verified, project_verified,
           pua_cleared, form_submitted,
           fees_cleared,
           library_dues, hostel_dues, transport_dues, other_dues,
           erp_attendance_pct, erp_attendance_present, erp_attendance_total,
           tg_remarks, updated_by, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, now())
         ON CONFLICT (student_id, session_id) DO UPDATE SET
           certificates_verified = COALESCE($3, tg_student_records.certificates_verified),
           project_verified = COALESCE($4, tg_student_records.project_verified),
           pua_cleared = COALESCE($5, tg_student_records.pua_cleared),
           form_submitted = COALESCE($6, tg_student_records.form_submitted),
           fees_cleared = COALESCE($7, tg_student_records.fees_cleared),
           library_dues = COALESCE($8, tg_student_records.library_dues),
           hostel_dues = COALESCE($9, tg_student_records.hostel_dues),
           transport_dues = COALESCE($10, tg_student_records.transport_dues),
           other_dues = COALESCE($11, tg_student_records.other_dues),
           erp_attendance_pct = COALESCE($12, tg_student_records.erp_attendance_pct),
           erp_attendance_present = COALESCE($13, tg_student_records.erp_attendance_present),
           erp_attendance_total = COALESCE($14, tg_student_records.erp_attendance_total),
           tg_remarks = COALESCE($15, tg_student_records.tg_remarks),
           updated_by = $16,
           updated_at = now()
         RETURNING *`,
        [
          studentId,
          sessionId,
          certificates_verified ?? null,
          project_verified ?? null,
          pua_cleared ?? null,
          form_submitted ?? null,
          fees_cleared ?? null,
          libraryDues ?? null,
          hostelDues ?? null,
          transportDues ?? null,
          otherDues ?? null,
          erp_attendance_pct ?? null,
          erp_attendance_present ?? null,
          erp_attendance_total ?? null,
          tg_remarks ?? null,
          req.user!.id,
        ]
      );

      let sheetSync: any = null;
      const expectedSheetText = form_submitted ? 'yes' : 'no';
      const formChangedOrUnwritten =
        typeof form_submitted === 'boolean' &&
        studentInfo?.enrollment_number &&
        (studentInfo.prev_form_submitted !== form_submitted ||
          String(studentInfo.prev_form_raw ?? '').trim().toLowerCase() !== expectedSheetText);

      if (formChangedOrUnwritten) {
        sheetSync = await writeFormSubmittedToGoogleSheet(
          studentInfo.enrollment_number,
          Number(studentInfo.semester_number ?? 5),
          form_submitted
        );
        if (sheetSync?.ok) {
          const rawLabel = form_submitted ? 'Yes' : 'No';
          await db.query(
            `UPDATE tg_student_records
                SET sheet_data = jsonb_set(COALESCE(sheet_data, '{}'::jsonb), '{form_submitted_raw}', to_jsonb($2::text), true)
              WHERE id = $1`,
            [rows[0].id, rawLabel]
          );
        }
      }

      await writeAudit({
        actorId: req.user!.id,
        actorRole: req.user!.roles[0],
        action: 'TG_CHECKLIST_UPDATED',
        entityType: 'tg_student_record',
        entityId: rows[0].id,
        newValue: { ...rows[0], ...(sheetSync ? { sheet_sync: sheetSync } : {}) },
        reason: 'TG verification checklist updated',
        ipAddress: req.ip,
      });

      res.json({ success: true, record: rows[0], sheet_sync: sheetSync });
    } catch (err) { next(err); }
  });

export default router;
