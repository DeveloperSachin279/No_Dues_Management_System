/**
 * Change detection — field-level diff between an uploaded workbook and current
 * DB state for a faculty subject or TG overall scope.
 * Produces a deterministic plan: rows with per-field outcomes.
 *   APPLIED / UNCHANGED / INVALID / CONFLICT (field-level)
 *   counts.new reports rows that will create a previously absent scope record.
 * Never deletes rows merely absent from a workbook (missing students are
 * reported, untouched — safe upsert semantics).
 */
import db from '../../db/db.js';
import { Scope, coerceValue } from './dictionary.js';
import { harvest, InspectedSheet } from './inspector.js';

export type FieldOutcome = 'APPLIED' | 'UNCHANGED' | 'INVALID' | 'CONFLICT' | 'NEW_RECORD';

export interface PlannedRow {
  rowNumber: number;
  enrollment: string;
  studentId: string | null;
  fields: Array<{
    field: string;
    oldValue: unknown;
    newValue: number | boolean | string | null;
    outcome: FieldOutcome;
    detail?: string;
  }>;
  rowOutcome: FieldOutcome;
}

export interface Plan {
  rows: PlannedRow[];
  counts: {
    new: number; changed: number; unchanged: number; invalid: number; conflict: number;
    missingFromWorkbook: number;
  };
  missingEnrollments: string[];   // DB rows absent from this workbook (reported, not deleted)
}

const MST_FIELDS = ['MST1', 'MST2'];
const isAssignment = (f: string) => /^A\d+$/.test(f);

export async function buildPlan(args: {
  scope: Scope;
  subjectId?: string;            // faculty scope
  tgId?: string;                 // TG scope
  sessionId: string;
  sectionId?: string;
  sheet: InspectedSheet;
  mapping: Record<number, string>;
}): Promise<Plan> {
  const { scope, subjectId, tgId, sessionId, sectionId, sheet, mapping } = args;
  const typed = harvest(sheet, mapping);

  // ---- DB context: students (enrollment → id) restricted to TG assignment or section scope
  let studentSql = `
    SELECT st.id, st.enrollment_number, st.full_name, st.section_id, st.department_id
      FROM students st
      JOIN user_roles ur  ON ur.user_id  = st.user_id
      JOIN roles r        ON r.id        = ur.role_id  AND r.name='STUDENT'
     WHERE st.session_id = $1 AND st.status = 'ACTIVE'`;
  const params: any[] = [sessionId];

  if (scope === 'TG_OVERALL' && tgId) {
    studentSql += ` AND (
      EXISTS (SELECT 1 FROM tg_student_assignments tsa WHERE tsa.tg_id=$2 AND tsa.student_id=st.id)
      OR EXISTS (SELECT 1 FROM tg_section_assignments tsa WHERE tsa.tg_id=$2 AND tsa.section_id=st.section_id)
    )`;
    params.push(tgId);
  } else if (scope === 'FACULTY_SUBJECT' && sectionId) {
    studentSql += ` AND st.section_id = $2`;
    params.push(sectionId);
  }
  const { rows: studentRows } = await db.query<{ id: string; enrollment_number: string; full_name: string; section_id?: string; department_id?: string }>(
    studentSql, params
  );
  const studentByEnrollment = new Map<string, { id: string; enrollment_number: string; full_name: string; section_id?: string; department_id?: string }>(
    studentRows.map((s) => [s.enrollment_number, s])
  );
  const dbEnrollments = new Set(studentByEnrollment.keys());

  // ---- Existing subject records (faculty scope)
  const mstByStudent = new Map<string, Map<string, number>>();
  const asgByStudent = new Map<string, Map<string, { marks: number | null; status: string }>>();
  const ssrByStudent = new Map<string, { total: number | null; present: number | null; pct: number | null }>();
  const tgByStudent = new Map<string, Record<string, any>>();
  const verifiedSubjectRows = new Set<string>();

  if (scope === 'FACULTY_SUBJECT' && subjectId) {
    const { rows } = await db.query(
      `SELECT student_id, exam_name, marks_obtained FROM mst_records WHERE subject_id = $1 AND exam_name IN ('MST1','MST2')`,
      [subjectId]
    );
    for (const r of rows) {
      if (!mstByStudent.has(r.student_id)) mstByStudent.set(r.student_id, new Map());
      mstByStudent.get(r.student_id)!.set(r.exam_name, Number(r.marks_obtained));
    }

    const { rows: asgRows } = await db.query(
      `SELECT student_id, assignment_name, marks_obtained, status FROM assignment_records WHERE subject_id = $1`,
      [subjectId]
    );
    for (const r of asgRows) {
      if (!asgByStudent.has(r.student_id)) asgByStudent.set(r.student_id, new Map());
      asgByStudent.get(r.student_id)!.set(r.assignment_name, {
        marks: r.marks_obtained === null ? null : Number(r.marks_obtained),
        status: r.status,
      });
    }

    const { rows: ssrRows } = await db.query(
      `SELECT student_id, attendance_total, attendance_present, attendance_pct
         FROM student_subject_records WHERE subject_id = $1`,
      [subjectId]
    );
    for (const r of ssrRows) {
      ssrByStudent.set(r.student_id, {
        total: r.attendance_total === null ? null : Number(r.attendance_total),
        present: r.attendance_present === null ? null : Number(r.attendance_present),
        pct: r.attendance_pct === null ? null : Number(r.attendance_pct),
      });
    }

    // Fields manually edited by an authorized user (not via Excel) are protected from overwrite.
    const { rows: protectedRows } = await db.query(
      `SELECT DISTINCT student_id FROM (
          SELECT student_id FROM mst_records
           WHERE subject_id=$1 AND source_import_id IS NULL AND updated_by IS NOT NULL
          UNION
          SELECT student_id FROM assignment_records
           WHERE subject_id=$1 AND source_import_id IS NULL AND updated_by IS NOT NULL
       ) t`,
      [subjectId]
    );
    for (const r of protectedRows) {
      verifiedSubjectRows.add(String(r.student_id));
    }
  }

  if (scope === 'TG_OVERALL' && tgId) {
    const { rows } = await db.query(
      `SELECT * FROM tg_student_records WHERE session_id = $1`,
      [sessionId]
    );
    for (const r of rows) tgByStudent.set(r.student_id, r);
  }

  // ---- Manual edits under TG scope protect TG-owned fields
  if (scope === 'TG_OVERALL' && tgId) {
    const { rows } = await db.query(
      `SELECT DISTINCT student_id FROM tg_student_records
        WHERE session_id=$1 AND source_import_id IS NULL AND updated_by IS NOT NULL`,
      [sessionId]
    );
    for (const r of rows) verifiedSubjectRows.add(String(r.student_id));
  }

  // ---- Diff
  const planRows: PlannedRow[] = [];
  const seenInWorkbook = new Set<string>();
  let cNew = 0, cChanged = 0, cUnchanged = 0, cInvalid = 0, cConflict = 0;
  const seenDup = new Set<number>(sheet.duplicateEnrollmentRows);

  for (const row of typed) {
    const student = studentByEnrollment.get(row.enrollment);

    if (seenDup.has(row.rowNumber)) {
      cInvalid++;
      planRows.push({
        rowNumber: row.rowNumber, enrollment: row.enrollment, studentId: student?.id ?? null,
        fields: [], rowOutcome: 'INVALID',
        detail: 'Duplicate enrollment row in workbook (first row wins)',
      } as PlannedRow);
      continue;
    }

    if (!student) {
      cInvalid++;
      planRows.push({
        rowNumber: row.rowNumber, enrollment: row.enrollment, studentId: null,
        fields: [], rowOutcome: 'INVALID',
        detail: scope === 'TG_OVERALL'
          ? 'Student not assigned to this Teacher Guardian'
          : 'Student not found in the database',
      } as PlannedRow);
      continue;
    }
    seenInWorkbook.add(row.enrollment);

    const fields: PlannedRow['fields'] = [];
    let rowHadChange = false;
    let rowHadInvalid = false;
    let rowHadConflict = false;

    const push = (field: string, oldV: unknown, newRaw: unknown, kind: 'number' | 'percent' | 'boolean' | 'status' | 'text', removable = false) => {
      const c = coerceValue(kind, newRaw);

      if (!c.ok) {
        rowHadInvalid = true;
        cInvalid++;
        fields.push({ field, oldValue: oldV ?? null, newValue: null, outcome: 'INVALID', detail: c.reason });
        return;
      }
      const normalized = kind === 'status' ? String(c.value) : c.value;

      // normalize comparison
      const cmpOld = oldV === null || oldV === undefined ? null : typeof oldV === 'number' ? Number(oldV) : oldV;
      const cmpNew = normalized === undefined ? null : normalized;
      const equal =
        cmpOld === null && cmpNew === null
        ? true
        : cmpOld === null || cmpNew === null
          ? false
          : cmpOld === cmpNew;

      if (equal) {
        cUnchanged++;
        fields.push({ field, oldValue: oldV ?? null, newValue: normalized, outcome: 'UNCHANGED' });
        return;
      }

      if (verifiedSubjectRows.has(student.id)) {
        rowHadConflict = true;
        cConflict++;
        fields.push({
          field, oldValue: oldV ?? null, newValue: normalized, outcome: 'CONFLICT',
          detail: 'This field was manually corrected by an authorized user; resolve to overwrite',
        });
        return;
      }

      rowHadChange = true;
      cChanged++;
      fields.push({ field, oldValue: oldV ?? null, newValue: normalized, outcome: 'APPLIED' });
    };

    if (scope === 'FACULTY_SUBJECT' && subjectId) {
      const mst = mstByStudent.get(student.id);
      const asg = asgByStudent.get(student.id);
      const ssr = ssrByStudent.get(student.id);

      for (const mstName of MST_FIELDS) {
        if (row.fields[mstName] !== undefined) {
          push(mstName, mst?.get(mstName) ?? null, row.fields[mstName], 'number');
        }
      }
      for (const [key, raw] of Object.entries(row.fields)) {
        if (isAssignment(key)) {
          const cur = asg?.get(key);
          const c = coerceValue('number', raw);
          if (c.ok && typeof c.value === 'number' && c.value !== null) {
            push(key, cur?.marks ?? null, c.value, 'number');
          } else {
            // completion words map to status records
            const cs = coerceValue('status', raw);
            if (cs.ok) {
              push(key, cur?.marks ?? null, raw, 'status');
            } else {
              rowHadInvalid = true;
              cInvalid++;
              fields.push({
                field: key, oldValue: cur?.marks ?? null, newValue: null, outcome: 'INVALID',
                detail: `Not a valid assignment value: "${String(raw)}"`,
              });
            }
          }
        }
      }
      if (row.fields['attendance_total'] !== undefined) push('attendance_total', ssr?.total ?? null, row.fields['attendance_total'], 'number');
      if (row.fields['attendance_present'] !== undefined) push('attendance_present', ssr?.present ?? null, row.fields['attendance_present'], 'number');
      if (row.fields['attendance_pct'] !== undefined) push('attendance_pct', ssr?.pct ?? null, row.fields['attendance_pct'], 'percent');
    }

    if (scope === 'TG_OVERALL') {
      const cur = tgByStudent.get(student.id) ?? {};
      for (const f of Object.keys(row.fields)) {
        if (!/^(erp_attendance_total|erp_attendance_present|erp_attendance_pct|fees_cleared|library_dues|hostel_dues|transport_dues|other_dues|tg_remarks)$/.test(f)) continue;
        const kind = /pct/.test(f) ? 'percent' : /^fees/.test(f) ? 'boolean' : /dues/.test(f) ? 'number' : 'text';
        push(f, cur[f] ?? null, row.fields[f], kind as any);
      }
    }

    const rowOutcome: FieldOutcome = rowHadConflict
      ? 'CONFLICT'
      : rowHadInvalid
        ? 'INVALID'
        : rowHadChange
          ? 'APPLIED'
          : 'UNCHANGED';
    // Outcomes already counted once per field inside push()/invalid branches —
    // do NOT double count here (invalid/conflict tallies are field-level).

    // Row-level "new record" signal: the student had no existing scope record
    // before this import. Kept separate from field-level changed counts so the
    // preview can show both without inflating either number.
    if (rowHadChange && rowOutcome === 'APPLIED') {
      const hadExistingRecord = scope === 'TG_OVERALL'
        ? tgByStudent.has(student.id)
        : (mstByStudent.has(student.id) || asgByStudent.has(student.id) || ssrByStudent.has(student.id));
      if (!hadExistingRecord) cNew++;
    }

    planRows.push({ rowNumber: row.rowNumber, enrollment: row.enrollment, studentId: student.id, fields, rowOutcome });
  }

  const missingEnrollments = [...dbEnrollments].filter((e) => !seenInWorkbook.has(e));

  return {
    rows: planRows,
    counts: {
      new: cNew,
      changed: cChanged,
      unchanged: cUnchanged,
      invalid: cInvalid,
      conflict: cConflict,
      missingFromWorkbook: missingEnrollments.length,
    },
    missingEnrollments,
  };
}
