import db, { QueryResult } from '../db/db.js';

/**
 * Audit service — the ONLY code path allowed to write audit_logs.
 * The table is append-only (DB-level triggers) and queried by HOD reporting.
 */
export interface AuditEntry {
  actorId?: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
  ipAddress?: string | null;
  importRef?: string | null;
}

export async function writeAudit(entry: AuditEntry): Promise<void> {
  try {
    await db.query(
      `INSERT INTO audit_logs
         (id, actor_id, actor_role, action, entity_type, entity_id, old_value, new_value, reason, ip_address, import_ref, created_at)
       VALUES
         ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())`,
      [
        crypto.randomUUID(),
        entry.actorId ?? null,
        entry.actorRole,
        entry.action,
        entry.entityType,
        entry.entityId,
        entry.oldValue === undefined ? null : JSON.stringify(entry.oldValue),
        entry.newValue === undefined ? null : JSON.stringify(entry.newValue),
        entry.reason ?? null,
        entry.ipAddress ?? null,
        entry.importRef ?? null,
      ]
    );
  } catch (err) {
    // Audit failure must never break the business operation; surface loudly in logs.
    const { log } = await import('./log.js');
    log.error('audit', 'FAILED_TO_WRITE_AUDIT', { entry, err: String(err) });
  }
}

export async function readAudit(limit = 100, offset = 0): Promise<QueryResult> {
  return db.query(
    `SELECT a.*, u.username AS actor_username
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
      ORDER BY a.created_at DESC
      LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
}
