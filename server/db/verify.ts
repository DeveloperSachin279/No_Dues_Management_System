/** Verifies the migrated Supabase schema: tables, RLS, triggers, uniques. */
import pg from 'pg';
import '../config/env.js';

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

try {
  const tables = await pool.query(`
    SELECT t.tablename, c.relrowsecurity AS rls
    FROM pg_tables t
    JOIN pg_class c ON c.relname = t.tablename AND c.relnamespace = 'public'::regnamespace
    WHERE t.schemaname = 'public' AND t.tablename <> '_migrations'
    ORDER BY 1`);
  const policies = await pool.query(`SELECT COUNT(*) AS n FROM pg_policies WHERE schemaname='public'`);
  const triggers = await pool.query(`SELECT tgname FROM pg_trigger WHERE tgname LIKE 'trg_audit%'`);
  const idx = await pool.query(`SELECT COUNT(*) AS n FROM pg_indexes WHERE schemaname='public' AND tablename <> '_migrations'`);

  await pool.query(`DELETE FROM roles`);
  await pool.query(`INSERT INTO roles (name) VALUES ('HOD')`);
  let dupOK = false;
  try { await pool.query(`INSERT INTO roles (name) VALUES ('HOD')`); } catch { dupOK = true; }

  console.log('Tables:', tables.rows.length);
  for (const r of tables.rows) console.log(`  ${r.tablename}  RLS=${r.rls ? 'ON' : 'OFF'}`);
  console.log('Anon-blocked policies:', policies.rows[0].n);
  console.log('Audit append-only triggers:', triggers.rows.map(r => r.tgname).join(', '));
  console.log('Indexes:', idx.rows[0].n);
  console.log('Unique constraint works:', dupOK);
} finally {
  await pool.end();
}
