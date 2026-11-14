/**
 * Guarded demo-data reset.
 *
 * Removes ALL business rows while preserving the migrated schema and the
 * _migrations ledger. This is deliberately destructive and requires an explicit
 * confirmation token. Run a backup first:
 *
 *   npm run db:backup
 *   npm run db:reset -- --confirm=RESET-DEMO-DATA
 *
 * The public.roles rows are removed too; the onboarding importer recreates them.
 * Nothing is written to audit_logs because the ledger itself is cleared.
 */
import pg from 'pg';
import { resolveSupabaseConnectionString } from './resolveConnection.js';
import '../config/env.js';

const CONFIRMATION = 'RESET-DEMO-DATA';

// Order is irrelevant with CASCADE, but keeping every application table here is
// important: a missing table would survive the reset and corrupt the next load.
const BUSINESS_TABLES = [
  'excel_import_changes',
  'excel_import_sheets',
  'excel_column_mappings',
  'excel_imports',
  'approval_actions',
  'tg_clearances',
  'subject_clearances',
  'hod_approvals',
  'no_dues_certificates',
  'remedial_records',
  'notifications',
  'audit_logs',
  'eligibility_results',
  'student_subject_records',
  'attendance_records',
  'attendance_sessions',
  'assignment_records',
  'mst_records',
  'tg_student_records',
  'tg_student_assignments',
  'tg_section_assignments',
  'faculty_subject_assignments',
  'subjects',
  'eligibility_policy_versions',
  'eligibility_policies',
  'students',
  'faculty_profiles',
  'user_roles',
  'password_reset_tokens',
  'users',
  'roles',
  'sections',
  'semesters',
  'academic_sessions',
  'departments',
  'system_settings',
];

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = process.argv.find((value) => value.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0) {
    const value = process.argv[index + 1];
    if (value && !value.startsWith('--')) return value;
  }
  return undefined;
}

async function main(): Promise<void> {
  if (arg('confirm') !== CONFIRMATION) {
    console.error(`Refusing to reset. Pass --confirm=${CONFIRMATION} after taking a backup.`);
    console.error('Example: npm run db:backup && npm run db:reset -- --confirm=RESET-DEMO-DATA');
    process.exit(1);
  }
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--allow-production')) {
    console.error('NODE_ENV=production: pass --allow-production as well after reviewing the backup.');
    process.exit(1);
  }

  const conn = await resolveSupabaseConnectionString();
  if (!conn) {
    console.error('✗ No DATABASE_URL / SUPABASE_DB_PASSWORD found in environment.');
    process.exit(1);
  }

  const pool = new pg.Pool({ connectionString: conn, ssl: { rejectUnauthorized: false }, application_name: 'ndms-reset' });
  const existing = await pool.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_migrations'`
  );
  const present = new Set(existing.rows.map((r) => r.tablename));
  const missing = BUSINESS_TABLES.filter((t) => !present.has(t));
  if (missing.length > 0) {
    console.error('✗ Refusing to reset: expected tables are missing (run migrations first):', missing.join(', '));
    await pool.end();
    process.exit(1);
  }

  try {
    const counts = await pool.query<{ users: number; students: number; subjects: number; imports: number }>(
      `SELECT
         (SELECT count(*)::int FROM users) AS users,
         (SELECT count(*)::int FROM students) AS students,
         (SELECT count(*)::int FROM subjects) AS subjects,
         (SELECT count(*)::int FROM excel_imports) AS imports`
    );
    console.log('About to delete:', counts.rows[0]);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `TRUNCATE TABLE ${BUSINESS_TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    const after = await pool.query<{ users: number; students: number }>(
      `SELECT (SELECT count(*)::int FROM users) AS users,
              (SELECT count(*)::int FROM students) AS students`
    );
    if (after.rows[0].users !== 0 || after.rows[0].students !== 0) {
      throw new Error('Reset verification failed: rows remain');
    }
    console.log('✓ All business data removed. Schema and _migrations preserved.');
    console.log('  Next: npm run db:onboard -- --file <master-data.xlsx> --password <temporary-password>');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('✗ Reset failed:', err);
  process.exit(1);
});
