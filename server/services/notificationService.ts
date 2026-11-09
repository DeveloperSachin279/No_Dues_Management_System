/**
 * Notification service — Phase 10.
 *
 * Notifications are created from real workflow transitions, inside the same
 * transaction as the stage change. Recipients are resolved from live DB
 * relationships (student user, TG authority, active HOD users); the actor never
 * receives a notification for their own action. Copy is derived only from the
 * stored student/subject/stage data — nothing is invented.
 */
export interface Queryable {
  query(sql: string, params?: any[]): Promise<{ rows: any[]; rowCount: number }>;
}

export type ClearanceRecordType = 'SUBJECT' | 'TG' | 'HOD';
export type ClearanceAction = 'VERIFY' | 'RETURN' | 'FORWARD' | 'APPROVE' | 'REJECT' | 'BLOCK';

export interface ClearanceNotificationContext {
  actorId: string;
  studentId: string;
  studentName: string;
  enrollmentNumber: string;
  recordType: ClearanceRecordType;
  action: ClearanceAction;
  /** Exit stage after the transition, for the entity reference. */
  stage: string;
  subject?: { id: string; code: string; name: string } | null;
  remarks?: string | null;
}

type NotificationKind =
  | 'ACTION_REQUIRED'
  | 'VERIFIED'
  | 'FORWARDED'
  | 'APPROVED'
  | 'REJECTED'
  | 'BLOCKED'
  | 'INFO';

interface NotificationDraft {
  userId: string;
  title: string;
  message: string;
  kind: NotificationKind;
  entityRef: Record<string, unknown>;
}

const REASON_LIMIT = 280;

function reasonSuffix(remarks: string | null | undefined): string {
  if (!remarks) return '';
  const text = remarks.length > REASON_LIMIT ? `${remarks.slice(0, REASON_LIMIT)}…` : remarks;
  return ` Reason: ${text}`;
}

function roleUrl(role: 'STUDENT' | 'TG' | 'HOD'): string {
  if (role === 'STUDENT') return '/student';
  if (role === 'TG') return '/tg/students';
  return '/hod/students';
}

async function studentRecipients(q: Queryable, studentId: string): Promise<string[]> {
  const { rows } = await q.query(
    `SELECT user_id FROM students WHERE id = $1 AND status = 'ACTIVE' AND user_id IS NOT NULL`,
    [studentId]
  );
  return rows.map((row) => String(row.user_id));
}

async function tgRecipients(q: Queryable, studentId: string): Promise<string[]> {
  const { rows } = await q.query(
    `SELECT DISTINCT fp.user_id
       FROM faculty_profiles fp
       JOIN users u ON u.id = fp.user_id AND u.status = 'ACTIVE'
      WHERE fp.status = 'ACTIVE'
        AND (
          EXISTS (
            SELECT 1 FROM tg_student_assignments tsa
             WHERE tsa.tg_id = fp.id AND tsa.student_id = $1
               AND tsa.session_id = (SELECT session_id FROM students WHERE id = $1)
          )
          OR EXISTS (
            SELECT 1 FROM tg_section_assignments tga
             JOIN students st ON st.id = $1
                              AND st.section_id = tga.section_id
                              AND st.session_id = tga.session_id
             WHERE tga.tg_id = fp.id
          )
        )`,
    [studentId]
  );
  return rows.map((row) => String(row.user_id));
}

async function hodRecipients(q: Queryable): Promise<string[]> {
  const { rows } = await q.query(
    `SELECT DISTINCT u.id
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
      WHERE r.name = 'HOD' AND u.status = 'ACTIVE'`
  );
  return rows.map((row) => String(row.id));
}

/**
 * Insert one notification per distinct recipient (excluding the actor) and
 * return the number of rows written. Runs on the caller's transaction client so
 * an action and its notifications commit together.
 */
export async function notifyClearanceEvent(
  q: Queryable,
  ctx: ClearanceNotificationContext
): Promise<number> {
  const drafts = new Map<string, NotificationDraft>();

  const add = (userId: string, draft: Omit<NotificationDraft, 'userId'>) => {
    if (!userId || userId === ctx.actorId || drafts.has(userId)) return;
    drafts.set(userId, { ...draft, userId });
  };

  const entityRef = (role: 'STUDENT' | 'TG' | 'HOD') => ({
    entity: 'CLEARANCE',
    record_type: ctx.recordType,
    action: ctx.action,
    stage: ctx.stage,
    student_id: ctx.studentId,
    enrollment_number: ctx.enrollmentNumber,
    student_name: ctx.studentName,
    subject_id: ctx.subject?.id ?? null,
    subject_code: ctx.subject?.code ?? null,
    url: roleUrl(role),
  });

  const reason = reasonSuffix(ctx.remarks);
  const studentLabel = `${ctx.enrollmentNumber} — ${ctx.studentName}`;

  const addStudent = async (draft: Omit<NotificationDraft, 'userId'>) => {
    for (const userId of await studentRecipients(q, ctx.studentId)) add(userId, draft);
  };

  if (ctx.recordType === 'SUBJECT') {
    const subjectLabel = ctx.subject ? `${ctx.subject.code} (${ctx.subject.name})` : 'A subject clearance';
    if (ctx.action === 'VERIFY') {
      await addStudent({
        title: 'Subject clearance verified',
        message: `Your ${subjectLabel} subject clearance was verified by faculty.`,
        kind: 'VERIFIED',
        entityRef: entityRef('STUDENT'),
      });
    } else if (ctx.action === 'RETURN') {
      await addStudent({
        title: 'Subject clearance needs correction',
        message: `${subjectLabel} was returned by faculty.${reason}`,
        kind: 'ACTION_REQUIRED',
        entityRef: entityRef('STUDENT'),
      });
    }
  } else if (ctx.recordType === 'TG') {
    if (ctx.action === 'VERIFY') {
      await addStudent({
        title: 'TG clearance verified',
        message: 'Your TG clearance was verified and is awaiting forwarding.',
        kind: 'VERIFIED',
        entityRef: entityRef('STUDENT'),
      });
    } else if (ctx.action === 'FORWARD') {
      await addStudent({
        title: 'Forwarded to HOD',
        message: 'Your no-dues case was forwarded to the HOD for final approval.',
        kind: 'FORWARDED',
        entityRef: entityRef('STUDENT'),
      });
      for (const userId of await hodRecipients(q)) {
        add(userId, {
          title: 'Clearance ready for HOD review',
          message: `${studentLabel} was forwarded by the TG and awaits your decision.`,
          kind: 'ACTION_REQUIRED',
          entityRef: entityRef('HOD'),
        });
      }
    } else if (ctx.action === 'RETURN') {
      await addStudent({
        title: 'TG clearance needs correction',
        message: `Your TG clearance was returned for correction.${reason}`,
        kind: 'ACTION_REQUIRED',
        entityRef: entityRef('STUDENT'),
      });
    } else if (ctx.action === 'BLOCK') {
      await addStudent({
        title: 'TG clearance blocked',
        message: `Your TG clearance was blocked. Contact the department office.${reason}`,
        kind: 'BLOCKED',
        entityRef: entityRef('STUDENT'),
      });
      for (const userId of await hodRecipients(q)) {
        add(userId, {
          title: 'Clearance blocked by TG',
          message: `${studentLabel} was blocked by the TG.${reason}`,
          kind: 'BLOCKED',
          entityRef: entityRef('HOD'),
        });
      }
    }
  } else if (ctx.recordType === 'HOD') {
    if (ctx.action === 'APPROVE') {
      await addStudent({
        title: 'No dues cleared',
        message: 'Your no-dues clearance was approved by the HOD.',
        kind: 'APPROVED',
        entityRef: entityRef('STUDENT'),
      });
      for (const userId of await tgRecipients(q, ctx.studentId)) {
        add(userId, {
          title: 'HOD approved a clearance',
          message: `${studentLabel} was approved by the HOD.`,
          kind: 'APPROVED',
          entityRef: entityRef('TG'),
        });
      }
    } else if (ctx.action === 'REJECT') {
      await addStudent({
        title: 'No dues request rejected',
        message: `The HOD rejected your no-dues request.${reason}`,
        kind: 'REJECTED',
        entityRef: entityRef('STUDENT'),
      });
      for (const userId of await tgRecipients(q, ctx.studentId)) {
        add(userId, {
          title: 'HOD rejected a clearance',
          message: `${studentLabel} was rejected by the HOD.${reason}`,
          kind: 'REJECTED',
          entityRef: entityRef('TG'),
        });
      }
    } else if (ctx.action === 'RETURN') {
      await addStudent({
        title: 'No dues case returned',
        message: `The HOD returned your case to the TG for correction.${reason}`,
        kind: 'ACTION_REQUIRED',
        entityRef: entityRef('STUDENT'),
      });
      for (const userId of await tgRecipients(q, ctx.studentId)) {
        add(userId, {
          title: 'HOD returned a clearance',
          message: `${studentLabel} was returned by the HOD to the TG for correction.${reason}`,
          kind: 'ACTION_REQUIRED',
          entityRef: entityRef('TG'),
        });
      }
    }
  }

  const list = Array.from(drafts.values());
  if (list.length === 0) return 0;

  const values: any[] = [];
  const placeholders = list.map((draft, index) => {
    const base = index * 5;
    values.push(draft.userId, draft.title, draft.message, draft.kind, JSON.stringify(draft.entityRef));
    return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}::jsonb, now())`;
  });

  await q.query(
    `INSERT INTO notifications (user_id, title, message, kind, entity_ref, created_at)
     VALUES ${placeholders.join(', ')}`,
    values
  );
  return list.length;
}
