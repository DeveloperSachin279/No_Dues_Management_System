import pg from 'pg';
import crypto from 'crypto';

export interface QueryResult<T = any> {
  rows: T[];
  rowCount: number;
}

/**
 * PostgreSQL adapter (Supabase primary production driver).
 * - Connection pooling handled by pg.Pool.
 * - Transactions via explicit BEGIN/COMMIT with the same client.
 * - Named advisory locks available for import serialization.
 */
export class PostgresAdapter {
  private pool!: pg.Pool;

  async init(connectionString: string): Promise<void> {
    this.pool = new pg.Pool({
      connectionString,
      ssl: { rejectUnauthorized: false }, // Supabase managed certs; data stays TLS-encrypted
      max: 20,                            // sized for ~310-student workflows + concurrent imports
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    await this.pool.query('SELECT 1');
  }

  async query<T = any>(sql: string, params: any[] = []): Promise<QueryResult<T>> {
    const res = await this.pool.query(sql, params);
    return { rows: res.rows as T[], rowCount: res.rowCount ?? 0 };
  }

  /** Runs fn with a dedicated client inside a transaction; rolls back on any throw. */
  async withTransaction<T>(fn: (client: { query(sql: string, params?: any[]): Promise<QueryResult> }) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const wrapper = {
        query: async (sql: string, params: any[] = []) => {
          const res = await client.query(sql, params);
          return { rows: res.rows, rowCount: res.rowCount ?? 0 };
        },
      };
      const out = await fn(wrapper);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) { /* swallow rollback error */ }
      throw err;
    } finally {
      client.release();
    }
  }

  /** Session-scoped advisory lock; used to serialize same-subject imports. */
  async acquireLock(key: string): Promise<void> {
    const hash = crypto.createHash('sha1').update(key).digest('hex').slice(0, 12);
    const n = parseInt(hash, 16) % 2147483647;
    await this.pool.query('SELECT pg_advisory_lock($1)', [n]);
  }

  async releaseLock(key: string): Promise<void> {
    const hash = crypto.createHash('sha1').update(key).digest('hex').slice(0, 12);
    const n = parseInt(hash, 16) % 2147483647;
    await this.pool.query('SELECT pg_advisory_unlock($1)', [n]);
  }

  async close(): Promise<void> {
    await this.pool?.end();
  }
}
