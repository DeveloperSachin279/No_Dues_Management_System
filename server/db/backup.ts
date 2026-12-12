/**
 * Logical database backup — writes every public table to NDJSON.
 *
 * Why not pg_dump? Production runs on Supabase from a Windows workstation where
 * pg_dump is not guaranteed to be installed. This script uses the same
 * DATABASE_URL as the application, so it works anywhere Node runs.
 *
 * Output: backups/ndms-<UTC timestamp>/<table>.ndjson + manifest.json
 * Restore is intentionally manual (review before loading); this is a safety
 * net before destructive maintenance, not an automated rollback mechanism.
 */
import '../config/env.js';
import fs from 'fs';
import path from 'path';
import pg from 'pg';
import { resolveSupabaseConnectionString } from './resolveConnection.js';

const OUT_ROOT = path.resolve(process.cwd(), 'backups');

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function isTransientNetworkError(err: any): boolean {
  const code = String(err?.code || '');
  return ['ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED'].includes(code);
}

async function main(): Promise<void> {
  const conn = await resolveSupabaseConnectionString();
  if (!conn) {
    console.error('✗ No DATABASE_URL / SUPABASE_DB_PASSWORD found in environment.');
    process.exit(1);
  }

  const pool = new pg.Pool({
    connectionString: conn,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 10_000,
    application_name: 'ndms-backup',
  });
  pool.on('error', () => undefined);

  const runDir = path.join(OUT_ROOT, `ndms-${stamp()}`);
  const manifest: {
    createdAt: string;
    sourceHost: string;
    tables: Array<{ table: string; rows: number; bytes: number }>;
  } = { createdAt: new Date().toISOString(), sourceHost: '', tables: [] };

  try {
    let hostRow: pg.QueryResult<{ host: string; db: string }> | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        hostRow = await pool.query<{ host: string; db: string }>(
          `SELECT inet_server_addr()::text AS host, current_database() AS db`
        );
        break;
      } catch (err) {
        if (attempt < 3 && isTransientNetworkError(err)) {
          console.warn(`⚠ Database connection blip (${(err as any)?.code}), retrying (${attempt}/3)...`);
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        throw err;
      }
    }

    manifest.sourceHost = `${hostRow?.rows[0]?.host ?? 'unknown'}/${hostRow?.rows[0]?.db ?? 'unknown'}`;

    const tables = await pool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND tablename <> '_migrations'
        ORDER BY tablename`
    );

    // Create output directory only after DB connection & schema listing succeed
    fs.mkdirSync(runDir, { recursive: true });

    for (const { tablename } of tables.rows) {
      const { rows } = await pool.query(`SELECT * FROM "${tablename}"`);
      const body = rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length > 0 ? '\n' : '');
      const file = path.join(runDir, `${tablename}.ndjson`);
      fs.writeFileSync(file, body, 'utf8');
      manifest.tables.push({ table: tablename, rows: rows.length, bytes: Buffer.byteLength(body) });
      console.log(`  ${tablename.padEnd(34)} ${String(rows.length).padStart(8)} rows`);
    }

    fs.writeFileSync(path.join(runDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`✓ Backup complete: ${runDir}`);
    console.log(`  Tables: ${manifest.tables.length}, rows: ${manifest.tables.reduce((n, t) => n + t.rows, 0)}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('✗ Backup failed:', err);
  process.exit(1);
});
