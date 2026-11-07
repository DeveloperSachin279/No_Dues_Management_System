/**
 * Apply engine — executes a change plan inside ONE transaction.
 * Includes: exact source attribution (source_import_id), field-level change
 * ledger, subject-aggregate refresh, eligibility recalc, staleness marking for
 * previously-verified clearance rows, and a transaction-scoped advisory lock per
 * subject/TG so concurrent same-target uploads serialize safely.
 *
 * Performance note: all writes are SET-BASED (unnest batches), not per-field
 * round-trips — a section-wide (~100-row) import stays within the scale budget.
 * Atomic: all-or-nothing per import.
 */
import db from '../../db/db.js';
import { writeAudit } from '../auditService.js';
import { calculateStudentSubjectEligibility } from '../eligibilityEngine.js';
import { Scope } from './dictionary.js';
import { Plan } from './changeDetector.js';
import { log } from '../log.js';

export interface ApplyResult {
  importId: string;
  status: 'COMPLETED';
  counts: { changed: number; unchanged: number; invalid: number; conflict: number; missing: number };
  changedRowsLogged: number;
  staleRecords: number;
}

type TxClient = { query(sql: string, params?: any[]): Promise<{ rows: any[] }> };

interface LedgerRow {
  studentId: string | null;
  rowNumber: number;
  field: string;
  old: string | null;
  new: string | null;
  outcome: string;
  detail: string | null;
}

/** Parallel chunks of n with bounded concurrency (pool-sized). */
async function inChunks<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}

const isAssignment = (f: string) => /^A\d+$/.test(f);

export async function applyPlan(args: {
  importId: string;
  scope: Scope;
  subjectId?: string;
  tgId?: string;
  sessionId: string;
  sectionId?: string;
  plan: Plan;
  actorId: string;
  actorRole: string;
  actorIp?: string;
}): Promise<ApplyResult> {
  const { importId, scope, subjectId, tgId, sessionId, plan, actorId, actorRole, actorIp } = args;

  // Same-target imports serialize via a transaction-scoped advisory lock inside
  // withTransaction — auto-released at COMMIT/ROLLBACK, cannot leak.
  const advisoryKey = scope === 'FACULTY_SUBJECT'
    ? `excel:subject:${subjectId}`
    : `excel:tg:${tgId}`;

  // Declared outside the transaction so post-commit eligibility recalc can use it.
  const touchedStudents = new Set<string>();

  const result = await db.withTransaction(async (tx) => {
    // Guard: confirm the pending import row exists & not applied twice
    const { rows: imports } = await tx.query(
      `SELECT * FROM excel_imports WHERE id = $1 FOR UPDATE`,
      [importId]
    );
    const imp = imports[0];
    if (!imp) throw new Error('Import not found');
    if (imp.status === 'COMPLETED') throw new Error('ALREADY_APPLIED');

    const ledger: LedgerRow[] = [];

    // ---- write-batch accumulators (set-based, one round-trip each)
    const mstB: { st: string[]; ex: string[]; marks: (number | null)[] } = { st: [], ex: [], marks: [] };
    const asgB: { st: string[]; nm: string[]; marks: (number | null)[]; status: string[] } = { st: [], nm: [], marks: [], status: [] };
    const attB: { st: string[]; total: (number | null)[]; present: (number | null)[]; pct: (number | null)[] } = { st: [], total: [], present: [], pct: [] };
    const tgB: {
      st: string[]; total: (number | null)[]; present: (number | null)[]; pct: (number | null)[];
      fees: (boolean | null)[]; library: (number | null)[]; hostel: (number | null)[];
      transport: (number | null)[]; other: (number | null)[]; remarks: (string | null)[];
    } = { st: [], total: [], present: [], pct: [], fees: [], library: [], hostel: [], transport: [], other: [], remarks: [] };

    for (const plannedRow of plan.rows) {
      // ---- ledger-only outcomes (INVALID / CONFLICT / UNCHANGED): recorded, never written
      for (const f of plannedRow.fields) {
        ledger.push({
          studentId: plannedRow.studentId,
          rowNumber: plannedRow.rowNumber,
          field: f.field,
          old: f.oldValue === null || f.oldValue === undefined ? null : String(f.oldValue),
          new: f.newValue === null || f.newValue === undefined ? null : String(f.newValue),
          outcome: f.outcome,
          detail: f.detail ?? null,
        });
      }
      if (plannedRow.rowOutcome === 'INVALID' && plannedRow.fields.length === 0) {
        ledger.push({
          studentId: plannedRow.studentId, rowNumber: plannedRow.rowNumber,
          field: '_', old: null, new: null, outcome: 'INVALID', detail:
            plannedRow.enrollment ? 'Row rejected' : 'Row rejected (no student match)',
        });
      }
      if (!plannedRow.studentId || plannedRow.rowOutcome !== 'APPLIED') continue;

      const st = plannedRow.studentId;
      touchedStudents.add(st);

      if (scope === 'FACULTY_SUBJECT' && subjectId) {
        let seat = attB.st.indexOf(st);
        if (seat === -1) {
          seat = attB.st.push(st) - 1;
          attB.total.push(null); attB.present.push(null); attB.pct.push(null);
        }
        for (const f of plannedRow.fields) {
          if (f.outcome !== 'APPLIED') continue;
          if (['MST1', 'MST2'].includes(f.field)) {
            mstB.st.push(st); mstB.ex.push(f.field); mstB.marks.push(Number(f.newValue));
          } else if (isAssignment(f.field)) {
            const v = f.newValue;
            if (typeof v === 'number') {
              asgB.st.push(st); asgB.nm.push(f.field);
              asgB.marks.push(v); asgB.status.push(v > 0 ? 'COMPLETED' : 'PENDING');
            } else {
              asgB.st.push(st); asgB.nm.push(f.field);
              asgB.marks.push(null); asgB.status.push(String(v));
            }
          } else if (f.field === 'attendance_total') attB.total[seat] = Number(f.newValue);
          else if (f.field === 'attendance_present') attB.present[seat] = Number(f.newValue);
          else if (f.field === 'attendance_pct') attB.pct[seat] = Number(f.newValue);
        }
      } else if (scope === 'TG_OVERALL') {
        let seat = tgB.st.indexOf(st);
        if (seat === -1) {
          seat = tgB.st.push(st) - 1;
          tgB.total.push(null); tgB.present.push(null); tgB.pct.push(null);
          tgB.fees.push(null); tgB.library.push(null); tgB.hostel.push(null);
          tgB.transport.push(null); tgB.other.push(null); tgB.remarks.push(null);
        }
        for (const f of plannedRow.fields) {
          if (f.outcome !== 'APPLIED') continue;
          const v = f.newValue as number | boolean | string | null;
          switch (f.field) {
            case 'erp_attendance_total': tgB.total[seat] = Number(v); break;
            case 'erp_attendance_present': tgB.present[seat] = Number(v); break;
            case 'erp_attendance_pct': tgB.pct[seat] = Number(v); break;
            case 'fees_cleared': tgB.fees[seat] = v === true || v === 'true'; break;
            case 'library_dues': tgB.library[seat] = Number(v); break;
            case 'hostel_dues': tgB.hostel[seat] = Number(v); break;
            case 'transport_dues': tgB.transport[seat] = Number(v); break;
            case 'other_dues': tgB.other[seat] = Number(v); break;
            case 'tg_remarks': tgB.remarks[seat] = v === null ? null : String(v); break;
          }
        }
      }
    }

    // ---------------------------------------------------------- faculty batch ----
    if (scope === 'FACULTY_SUBJECT' && subjectId) {
      if (mstB.st.length > 0) {
        await tx.query(
          `INSERT INTO mst_records
             (id, student_id, subject_id, exam_name, marks_obtained, max_marks, source_import_id, updated_by, created_at, updated_at)
           SELECT gen_random_uuid(), u.st, $2, u.ex, u.marks, 25, $3, $4, now(), now()
             FROM unnest($1::uuid[], $5::text[], $6::numeric[]) AS u(st, ex, marks)
           ON CONFLICT (student_id, subject_id, exam_name) DO UPDATE SET
             marks_obtained = EXCLUDED.marks_obtained,
             source_import_id = EXCLUDED.source_import_id,
             updated_by = EXCLUDED.updated_by,
             updated_at = now()`,
          [mstB.st, subjectId, importId, actorId, mstB.ex, mstB.marks]
        );
      }
      if (asgB.st.length > 0) {
        await tx.query(
          `INSERT INTO assignment_records
             (id, student_id, subject_id, assignment_name, marks_obtained, status, source_import_id, updated_by, created_at, updated_at)
           SELECT gen_random_uuid(), u.st, $2, u.nm, u.marks, u.status, $3, $4, now(), now()
             FROM unnest($1::uuid[], $5::text[], $6::numeric[], $7::text[]) AS u(st, nm, marks, status)
           ON CONFLICT (student_id, subject_id, assignment_name) DO UPDATE SET
             marks_obtained = EXCLUDED.marks_obtained, status = EXCLUDED.status,
             source_import_id = EXCLUDED.source_import_id, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [asgB.st, subjectId, importId, actorId, asgB.nm, asgB.marks, asgB.status]
        );
      }
      if (attB.st.length > 0) {
        await tx.query(
          `INSERT INTO student_subject_records AS tgt
             (id, student_id, subject_id, attendance_total, attendance_present, attendance_pct,
              last_source_import_id, source_updated_at, updated_at)
           SELECT gen_random_uuid(), u.st, $2, u.total, u.present, u.pct, $3, now(), now()
             FROM unnest($1::uuid[], $4::numeric[], $5::numeric[], $6::numeric[]) AS u(st, total, present, pct)
           ON CONFLICT (student_id, subject_id) DO UPDATE SET
             attendance_total   = COALESCE(EXCLUDED.attendance_total, tgt.attendance_total),
             attendance_present = COALESCE(EXCLUDED.attendance_present, tgt.attendance_present),
             attendance_pct     = COALESCE(EXCLUDED.attendance_pct, tgt.attendance_pct),
             last_source_import_id = EXCLUDED.last_source_import_id,
             source_updated_at  = now(), updated_at = now()`,
          [attB.st, subjectId, importId, attB.total, attB.present, attB.pct]
        );
      }

      // Stamp source attribution for every touched student (fills missing rows too).
      if (touchedStudents.size > 0) {
        await tx.query(
          `INSERT INTO student_subject_records AS tgt
             (id, student_id, subject_id, last_source_import_id, source_updated_at, updated_at)
           SELECT gen_random_uuid(), u.st, $2, $3, now(), now()
             FROM unnest($1::uuid[]) AS u(st)
           ON CONFLICT (student_id, subject_id) DO UPDATE SET
             last_source_import_id = EXCLUDED.last_source_import_id,
             source_updated_at = now(), updated_at = now()`,
          [[...touchedStudents], subjectId, importId]
        );
        // Derive pct when totals present; derive totals when only pct present.
        await tx.query(
          `UPDATE student_subject_records SET
             attendance_pct = CASE
               WHEN attendance_total > 0 AND attendance_present IS NOT NULL
                 THEN ROUND((attendance_present::numeric / attendance_total) * 100, 2)
               ELSE attendance_pct END
           WHERE student_id = ANY($1::uuid[]) AND subject_id = $2`,
          [[...touchedStudents], subjectId]
        );
        await tx.query(
          `UPDATE student_subject_records SET
             attendance_total = CASE
               WHEN attendance_total IS NULL AND attendance_pct IS NOT NULL THEN 100
               ELSE attendance_total END,
             attendance_present = CASE
               WHEN attendance_present IS NULL AND attendance_pct IS NOT NULL AND attendance_total > 0
                 THEN ROUND((attendance_pct / 100.0 * attendance_total)::numeric, 0)
               ELSE attendance_present END
           WHERE student_id = ANY($1::uuid[]) AND subject_id = $2 AND attendance_pct IS NOT NULL`,
          [[...touchedStudents], subjectId]
        );
      }
    }

    // ------------------------------------------------------------- TG batch ----
    if (scope === 'TG_OVERALL' && tgB.st.length > 0) {
      await tx.query(
        `INSERT INTO tg_student_records AS tgt
           (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
            fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks,
            source_import_id, updated_by, created_at, updated_at)
         SELECT gen_random_uuid(), u.st, $2, u.total, u.present, u.pct, u.fees, u.library, u.hostel,
                u.transport, u.other, u.remarks, $3, $4, now(), now()
           FROM unnest($1::uuid[], $5::numeric[], $6::numeric[], $7::numeric[], $8::boolean[],
                       $9::numeric[], $10::numeric[], $11::numeric[], $12::numeric[], $13::text[])
                AS u(st, total, present, pct, fees, library, hostel, transport, other, remarks)
         ON CONFLICT (student_id, session_id) DO UPDATE SET
           erp_attendance_total   = COALESCE(EXCLUDED.erp_attendance_total, tgt.erp_attendance_total),
           erp_attendance_present = COALESCE(EXCLUDED.erp_attendance_present, tgt.erp_attendance_present),
           erp_attendance_pct     = COALESCE(EXCLUDED.erp_attendance_pct, tgt.erp_attendance_pct),
           fees_cleared           = COALESCE(EXCLUDED.fees_cleared, tgt.fees_cleared),
           library_dues           = COALESCE(EXCLUDED.library_dues, tgt.library_dues),
           hostel_dues            = COALESCE(EXCLUDED.hostel_dues, tgt.hostel_dues),
           transport_dues         = COALESCE(EXCLUDED.transport_dues, tgt.transport_dues),
           other_dues             = COALESCE(EXCLUDED.other_dues, tgt.other_dues),
           tg_remarks             = COALESCE(EXCLUDED.tg_remarks, tgt.tg_remarks),
           source_import_id       = EXCLUDED.source_import_id,
           updated_by             = EXCLUDED.updated_by,
           updated_at             = now()`,
        [tgB.st, sessionId, importId, actorId,
         tgB.total, tgB.present, tgB.pct, tgB.fees, tgB.library, tgB.hostel, tgB.transport, tgB.other, tgB.remarks]
      );
      await tx.query(
        `UPDATE tg_student_records SET
           erp_attendance_pct = CASE
             WHEN erp_attendance_total > 0 AND erp_attendance_present IS NOT NULL
               THEN ROUND((erp_attendance_present::numeric / erp_attendance_total) * 100, 2)
             ELSE erp_attendance_pct END
         WHERE student_id = ANY($1::uuid[]) AND session_id = $2`,
        [tgB.st, sessionId]
      );
      await tx.query(
        `UPDATE tg_student_records SET
           erp_attendance_total = CASE
             WHEN erp_attendance_total IS NULL AND erp_attendance_pct IS NOT NULL THEN 100
             ELSE erp_attendance_total END,
           erp_attendance_present = CASE
             WHEN erp_attendance_present IS NULL AND erp_attendance_pct IS NOT NULL AND erp_attendance_total > 0
               THEN ROUND((erp_attendance_pct / 100.0 * erp_attendance_total)::numeric, 0)
             ELSE erp_attendance_present END
         WHERE student_id = ANY($1::uuid[]) AND session_id = $2 AND erp_attendance_pct IS NOT NULL`,
        [tgB.st, sessionId]
      );
    }

    // ------------------------------------------------------ change ledger ----
    if (ledger.length > 0) {
      await tx.query(
        `INSERT INTO excel_import_changes
           (id, import_id, student_id, row_number, field_name, old_value, new_value, outcome, detail)
         SELECT gen_random_uuid(), $1, u.st, u.rn, u.fn, u.ov, u.nv, u.oc, u.dl
           FROM unnest(
             $2::uuid[], $3::int[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[]
           ) AS u(st, rn, fn, ov, nv, oc, dl)`,
        [
          importId,
          ledger.map((l) => l.studentId),
          ledger.map((l) => l.rowNumber),
          ledger.map((l) => l.field),
          ledger.map((l) => l.old),
          ledger.map((l) => l.new),
          ledger.map((l) => l.outcome),
          ledger.map((l) => l.detail),
        ]
      );
    }

    // ---- Staleness: previously VERIFIED/FORWARDED clearances touched by data change
    let staleCount = 0;
    if (scope === 'FACULTY_SUBJECT' && subjectId && touchedStudents.size > 0) {
      const ids = [...touchedStudents];
      const staleRows = await tx.query(
        `UPDATE subject_clearances
            SET stale_reason = 'Subject data changed after verification (import '||$1||')',
                updated_at = now()
          WHERE student_id = ANY($2::uuid[]) AND subject_id = $3
            AND faculty_stage IN ('VERIFIED','FORWARDED')
          RETURNING student_id, faculty_stage`,
        [importId, ids, subjectId]
      );
      staleCount = staleRows.rows.length;

      if (staleRows.rows.length > 0) {
        await tx.query(
          `INSERT INTO approval_actions (id, actor_id, actor_role, action, record_type, record_id, student_id, entry_stage, exit_stage, reason)
           SELECT gen_random_uuid(), $1, $2, 'STALE_MARKED', 'SUBJECT', $3, u.sid, u.stg, u.stg, $4
             FROM unnest($5::uuid[], $6::text[]) AS u(sid, stg)`,
          [actorId, actorRole, subjectId,
           `Data changed by import ${importId}`,
           staleRows.rows.map((r: any) => r.student_id),
           staleRows.rows.map((r: any) => r.faculty_stage)]
        );
      }
    }

    // ---- Import completion
    const changedLedger = ledger.filter((c) => c.outcome === 'APPLIED').length;
    await tx.query(
      `UPDATE excel_imports SET
          status='COMPLETED',
          rows_total = $2,
          rows_changed = $3,
          rows_unchanged = $4,
          rows_invalid = $5,
          rows_conflict = $6,
          completed_at = now()
        WHERE id = $1`,
      [
        importId,
        plan.rows.length,
        changedLedger,
        plan.counts.unchanged,
        plan.counts.invalid,
        plan.counts.conflict,
      ]
    );

    return { changedLedger, staleCount };
  }, { advisoryKey });

  // ---- Eligibility recalculation outside the tx (idempotent, parallel chunks;
  // loss of network to one student never rolls back the import itself).
  if (scope === 'FACULTY_SUBJECT' && subjectId && touchedStudents.size > 0) {
    const touched = [...touchedStudents];
    await inChunks(touched, 8, async (sid) => {
      try {
        await calculateStudentSubjectEligibility(sid, subjectId);
      } catch (err) {
        log.error('excel', 'eligibility_recalc_failed', { studentId: sid, subjectId, err: String(err) });
      }
    });
  }

  // ---- Audit + attribute actor
  await writeAudit({
    actorId,
    actorRole,
    action: 'EXCEL_IMPORT_APPLIED',
    entityType: scope === 'FACULTY_SUBJECT' ? 'subject' : 'tg_student_records',
    entityId: subjectId ?? tgId ?? sessionId,
    newValue: { importId, counts: plan.counts },
    reason: `Excel sync applied (${scope})`,
    ipAddress: actorIp,
    importRef: importId,
  });

  return {
    importId,
    status: 'COMPLETED',
    counts: {
      changed: result.changedLedger,
      unchanged: plan.counts.unchanged,
      invalid: plan.counts.invalid,
      conflict: plan.counts.conflict,
      missing: plan.counts.missingFromWorkbook,
    },
    changedRowsLogged: result.changedLedger,
    staleRecords: result.staleCount,
  };
}
