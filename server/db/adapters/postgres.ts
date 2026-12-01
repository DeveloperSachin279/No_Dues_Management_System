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
  private keepAliveTimer: NodeJS.Timeout | null = null;

  private normalizeConnectionString(connectionString: string): string {
    try {
      if (process.env.PG_FORCE_SESSION_MODE === '1') return connectionString;
      const parsed = new URL(connectionString);
      if (/\.pooler\.supabase\.com$/i.test(parsed.hostname) && (parsed.port === '5432' || !parsed.port)) {
        // Supavisor Session Mode (5432) caps at 15 total clients on free tier; Transaction Mode (6543) handles web concurrency.
        parsed.port = '6543';
        return parsed.toString();
      }
    } catch {
      // Leave non-standard connection URIs untouched
    }
    return connectionString;
  }

  private createPool(connectionString: string): pg.Pool {
    const pool = new pg.Pool({
      connectionString,
      ssl: { rejectUnauthorized: false }, // Supabase managed certs; data stays TLS-encrypted
      min: 1,                             // Keep 1 warm connection ready
      max: 8,                             // Safe concurrency for Supabase Supavisor transaction pooler (6543)
      idleTimeoutMillis: 60_000,          // Release idle extra clients promptly within 60s
      connectionTimeoutMillis: 10_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    });

    // Handle idle client errors so unexpected network blips/DNS drops don't crash Node
    pool.on('error', (err: any) => {
      console.warn('[postgres-pool] Idle client network error (handled):', err?.message || err);
    });
    return pool;
  }

  async init(connectionString: string): Promise<void> {
    const effectiveUrl = this.normalizeConnectionString(connectionString);
    this.pool = this.createPool(effectiveUrl);

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.pool.query('SELECT 1');
        break;
      } catch (err: any) {
        const code = String(err?.code || '');
        const isTransientNet = code === 'ENOTFOUND' || code === 'ECONNRESET' || code === 'EAI_AGAIN';
        if (isTransientNet && attempt < 2) {
          console.warn(`[postgres-pool] Startup transient network error (${code}), retrying in 1.5s...`);
          await new Promise((resolve) => setTimeout(resolve, 1500));
          continue;
        }
        throw err;
      }
    }

    // Light periodic heartbeat (unref'd so short-lived CLI scripts still exit immediately)
    if (!this.keepAliveTimer) {
      this.keepAliveTimer = setInterval(() => {
        this.pool.query('SELECT 1').catch(() => {});
      }, 25_000);
      this.keepAliveTimer.unref();
    }
  }

  async query<T = any>(sql: string, params: any[] = []): Promise<QueryResult<T>> {
    try {
      const res = await this.pool.query(sql, params);
      return { rows: res.rows as T[], rowCount: res.rowCount ?? 0 };
    } catch (err: any) {
      // Retry once on transient network/DNS blip (ENOTFOUND, ECONNRESET, EAI_AGAIN)
      if (err.code === 'ENOTFOUND' || err.code === 'ECONNRESET' || err.code === 'EAI_AGAIN') {
        console.warn(`[postgres-pool] Transient network error (${err.code}), retrying query in 1.2s...`);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const retryRes = await this.pool.query(sql, params);
        return { rows: retryRes.rows as T[], rowCount: retryRes.rowCount ?? 0 };
      }
      throw err;
    }
  }

  /**
   * Runs fn with a dedicated client inside a transaction; rolls back on any throw.
   * advisoryKey: acquires a transaction-scoped advisory lock (pg_advisory_xact_lock)
   * on the SAME client — auto-released at COMMIT/ROLLBACK, so same-target imports
   * serialize across processes and no session lock can ever leak on pooled connections.
   */
  async withTransaction<T>(
    fn: (client: { query(sql: string, params?: any[]): Promise<QueryResult> }) => Promise<T>,
    opts?: { advisoryKey?: string }
  ): Promise<T> {
    let client: pg.PoolClient;
    try {
      client = await this.pool.connect();
    } catch (err: any) {
      if (err.code === 'ENOTFOUND' || err.code === 'ECONNRESET' || err.code === 'EAI_AGAIN') {
        console.warn(`[postgres-pool] Transient connect blip (${err.code}), retrying in 1.2s...`);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        client = await this.pool.connect();
      } else {
        throw err;
      }
    }
    try {
      await client.query('BEGIN');
      if (opts?.advisoryKey) {
        const hash = crypto.createHash('sha1').update(opts.advisoryKey).digest('hex').slice(0, 12);
        const n = parseInt(hash, 16) % 2147483647;
        await client.query('SELECT pg_advisory_xact_lock($1)', [n]);
      }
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
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    await this.pool?.end();
  }
}
