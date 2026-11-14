/**
 * Field dictionary — canonical system fields + alias patterns.
 * The engine NEVER invents mappings silently; unmatched columns stay explicit
 * for mapping confirmation. Saved mappings persist per (scope, subject/tg,
 * header-signature, source header) so later uploads reuse them.
 */

export type Scope = 'FACULTY_SUBJECT' | 'TG_OVERALL' | 'HOD_STUDENTS';

export interface FieldDef {
  field: string;              // canonical name (also used in change ledger)
  scope: Scope;
  label: string;              // human label in the mapping UI
  aliases: RegExp[];          // auto-match patterns (normalized text)
  kind: 'number' | 'percent' | 'boolean' | 'status' | 'text';
  required?: boolean;
  /** For multi-instance fields like assignments A1..A8 */
  expandable?: { pattern: RegExp; base: string; count?: number };
}

const ENROLLMENT = ['enrollment', 'enrolment', 'enroll', 'roll', 'regd', 'registration', 'reg no', 'usn', 'seatno', 'seat no'];

// FACULTY_SUBJECT — subject-scoped academic fields (faculty-owned)
const FACULTY_FIELDS: FieldDef[] = [
  {
    field: 'enrollment_number', scope: 'FACULTY_SUBJECT', kind: 'text', required: true,
    label: 'Enrollment Number',
    aliases: ENROLLMENT.map((k) => new RegExp(`^${k}`)),
  },
  {
    field: 'student_name', scope: 'FACULTY_SUBJECT', kind: 'text',
    label: 'Student Name (informational)',
    aliases: [/^name$/, /student\s*name/, /^full\s*name/],
  },
  {
    field: 'MST1', scope: 'FACULTY_SUBJECT', kind: 'number',
    label: 'MST 1 Marks',
    aliases: [/^mst[-_ ]*1/, /^mst1$/, /^internal[-_ ]*1/, /^test[-_ ]*1/],
  },
  {
    field: 'MST2', scope: 'FACULTY_SUBJECT', kind: 'number',
    label: 'MST 2 Marks',
    aliases: [/^mst[-_ ]*2/, /^mst2$/, /^internal[-_ ]*2/, /^test[-_ ]*2/],
  },
  {
    field: 'attendance_total', scope: 'FACULTY_SUBJECT', kind: 'number',
    label: 'Subject Attendance — Total Held',
    aliases: [/total\s*(held|classes|sessions|lectures|conducted)/, /^classes\s*held/, /^total$/],
  },
  {
    field: 'attendance_present', scope: 'FACULTY_SUBJECT', kind: 'number',
    label: 'Subject Attendance — Present',
    aliases: [/total\s*present/, /^present$/, /present$/, /attended/, /classes\s*attended/],
  },
  {
    field: 'attendance_pct', scope: 'FACULTY_SUBJECT', kind: 'percent',
    label: 'Subject Attendance % (if totals absent)',
    aliases: [/attendance\s*(%|percent|pct)/, /%?\s*attendance$/, /^attendance/],
  },
  {
    field: 'ASSIGNMENT_SET', scope: 'FACULTY_SUBJECT', kind: 'number',
    label: 'Assignment',
    aliases: [/^assignment/, /^assign/, /^ass(?!\w)/, /^a\d+$/],
    expandable: { pattern: /(?:assignment|assign|ass|a)[-_ ]*(\d+)/, base: 'A', count: 20 },
  },
];

// TG_OVERALL — student-level dues / ERP attendance (TG-owned; NEVER touches subject data)
const TG_FIELDS: FieldDef[] = [
  {
    field: 'enrollment_number', scope: 'TG_OVERALL', kind: 'text', required: true,
    label: 'Enrollment Number',
    aliases: ENROLLMENT.map((k) => new RegExp(`^${k}`)),
  },
  {
    field: 'student_name', scope: 'TG_OVERALL', kind: 'text',
    label: 'Student Name (informational)',
    aliases: [/^name$/, /student\s*name/, /^full\s*name/],
  },
  {
    field: 'erp_attendance_total', scope: 'TG_OVERALL', kind: 'number',
    label: 'ERP Overall Attendance — Total Held',
    aliases: [/total\s*(held|classes|sessions)/, /overall\s*total/],
  },
  {
    field: 'erp_attendance_present', scope: 'TG_OVERALL', kind: 'number',
    label: 'ERP Overall Attendance — Present',
    aliases: [/total\s*present/, /overall\s*present/],
  },
  {
    field: 'erp_attendance_pct', scope: 'TG_OVERALL', kind: 'percent',
    label: 'ERP Overall Attendance %',
    aliases: [/overall\s*attendance/, /attendance\s*(%|percent|pct)/, /^erp\s*attendance/],
  },
  {
    field: 'fees_cleared', scope: 'TG_OVERALL', kind: 'boolean',
    label: 'Fees Cleared (Yes/No/Paid/Pending)',
    aliases: [/fees?/, /fee\s*(cleared|paid|status)/],
  },
  {
    field: 'library_dues', scope: 'TG_OVERALL', kind: 'number',
    label: 'Library Dues (amount or 0/clear)',
    aliases: [/library/, /lib\./],
  },
  {
    field: 'hostel_dues', scope: 'TG_OVERALL', kind: 'number',
    label: 'Hostel Dues',
    aliases: [/hostel/],
  },
  {
    field: 'transport_dues', scope: 'TG_OVERALL', kind: 'number',
    label: 'Transport Dues',
    aliases: [/transport/],
  },
  {
    field: 'other_dues', scope: 'TG_OVERALL', kind: 'number',
    label: 'Other Dues',
    aliases: [/other\s*dues/, /^dues$/, /misc/, /fine/],
  },
  {
    field: 'tg_remarks', scope: 'TG_OVERALL', kind: 'text',
    label: 'TG Remarks',
    aliases: [/remark/, /comment/, /^note/],
  },
];

const DICTIONARY: FieldDef[] = [...FACULTY_FIELDS, ...TG_FIELDS];

export function fieldsForScope(scope: Scope): FieldDef[] {
  return DICTIONARY.filter((f) => f.scope === scope);
}

export function normalizeHeader(raw: string): string {
  return String(raw || '')
    .replace(/\u00a0/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9% ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface HeaderMatch {
  field: string | null;   // canonical field, or expanded assignment name e.g. 'A1'
  matchedBy: 'alias' | 'manual';
}

/** Matches a normalized header to the scope dictionary. Assignments expand A1..A20. */
export function matchHeader(normalized: string, scope: Scope): HeaderMatch {
  const fields = fieldsForScope(scope);
  for (const f of fields) {
    if (f.expandable) {
      const m = f.expandable.pattern.exec(normalized);
      if (m) {
        const idx = parseInt(m[1], 10);
        if (Number.isFinite(idx) && idx >= 1 && idx <= (f.expandable.count ?? 20)) {
          return { field: `${f.expandable.base}${idx}`, matchedBy: 'alias' };
        }
      } else {
        continue;
      }
      continue;
    }
    if (f.aliases.some((re) => re.test(normalized))) {
      return { field: f.field, matchedBy: 'alias' };
    }
  }
  return { field: null, matchedBy: 'manual' };
}

/** Human values → typed canonical value. Returns {ok,value} or {ok:false}. */
export function coerceValue(kind: FieldDef['kind'], raw: unknown):
  { ok: true; value: number | boolean | string | null } | { ok: false; reason: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null };

  if (kind === 'percent' || kind === 'number') {
    if (typeof raw === 'number' && Number.isFinite(raw)) return { ok: true, value: raw };
    const s = String(raw).replace(/[,\s]+/g, '').replace('%', '');
    if (s === '' || s === '-') return { ok: true, value: null };
    const n = Number(s);
    if (!Number.isFinite(n)) return { ok: false, reason: `Not a number: "${String(raw)}"` };
    return { ok: true, value: n };
  }

  if (kind === 'boolean') {
    const s = String(raw).trim().toLowerCase();
    if (['paid', 'yes', 'y', 'cleared', 'clear', 'nil', 'none', 'no dues', 'true', '1'].includes(s)) return { ok: true, value: true };
    if (['pending', 'due', 'no', 'n', 'false', '0', 'outstanding'].includes(s)) return { ok: true, value: false };
    if (s === '') return { ok: true, value: null };
    return { ok: false, reason: `Not a Yes/No/Paid/Pending value: "${String(raw)}"` };
  }

  if (kind === 'status') {
    const s = String(raw).trim().toLowerCase();
    if (['done', 'submitted', 'completed', 'complete', '✓', 'yes', 'y', 's', 's'].includes(s)) return { ok: true, value: 'COMPLETED' };
    if (['pending', 'not submitted', 'incomplete', 'n', 'no', '⌀', '-'].includes(s)) return { ok: true, value: 'PENDING' };
    return { ok: false, reason: `Not a completion value: "${String(raw)}"` };
  }

  // text
  const s = String(raw).trim();
  return { ok: true, value: s === '' ? null : s };
}
