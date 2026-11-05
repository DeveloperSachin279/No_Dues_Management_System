/**
 * Migration runner — applies server/db/migrations/*.sql in lexical order.
 * Tracks applied migrations in _migrations (created on demand).
 *
 *Connect string resolution (in order): DATABASE_URL env;
 * composed from SUPABASE_URL + SUPABASE_DB_PASSWORD.
 */
import fs from 'fs';
import path from 'path';
import pg from 'pg';
import { resolveSupabaseConnectionString } from './resolveConnection.js';
import '../config/env.js';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'server', 'db', 'migrations');

async function main() {
  const conn = await resolveSupabaseConnectionString();
  if (!conn) {
    console.error('✗ No DATABASE_URL / SUPABASE_DB_PASSWORD found in environment.');
    process.exit(1);
  }

  const pool = new pg.Pool({ connectionString: conn, ssl: { rejectUnauthorized: false } });

  pool.on('error', () => { /* keep surface quiet; migration errors bubble explicitly */ });

  // Track table (safe to create before migrations itself)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name       TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const { rows: applied } = await pool.query<{ name: string }>('SELECT name FROM _migrations ORDER BY name');
  const appliedSet = new Set(applied.map((r) => r.name));

  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  if (files.length === 0) {
    console.error('✗ No migration files found in', MIGRATIONS_DIR);
    process.exit(1);
  }

  const client = await pool.connect();
  try {
    for (const file of files) {
      if (appliedSet.has(file)) {
        console.log(`↷ ${file} (already applied)`);
        continue;
      }

      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`✓ ${file} applied`);
      } catch (err) {
        await client.query('ROLLBACK');
        console.error(`✗ ${file} FAILED — rolled back`);
        const pgErr = err as { message?: string; position?: number };
        if (pgErr?.position && pgErr?.message) {
          const pos = Number(pgErr.position);
          const near = pos && Number.isFinite(pos) ? ` near "${sql.slice(Math.max(0, pos - 60), pos + 40)}"` : '';
          console.error(`   ${pgErr.message}${near}`);
        } else {
          console.error(err);
        }
        process.exit(1);
      }
    }
    console.log('✓ All migrations applied');
    process.exit(0);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
