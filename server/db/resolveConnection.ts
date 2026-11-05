import pg from 'pg';

/**
 * Resolves the Supabase Postgres connection string for server-side access.
 *
 * Precedence:
 *  1. DATABASE_URL env (full postgres:// URI — recommended, copy from
 *     Supabase → Project Settings → Database → Connection string → URI)
 *  2. SUPABASE_DB_PASSWORD env — composes candidates and probes connectivity:
 *     direct endpoint first, then common pooler regions (IPv4-only networks
 *     usually need the pooler).
 *
 * Returns null when no credential path exists.
 */
export async function resolveSupabaseConnectionString(): Promise<string | null> {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;

  const base = process.env.SUPABASE_URL;
  const password = process.env.SUPABASE_DB_PASSWORD;
  if (!base || !password) return null;

  const ref = base.replace(/^https?:\/\//, '').split('.')[0];
  const enc = encodeURIComponent(password);

  const candidates = [
    `postgresql://postgres:${enc}@db.${ref}.supabase.co:5432/postgres`,
    'aws-0-ap-south-1', 'aws-0-us-east-1', 'aws-0-ap-southeast-1',
    'aws-0-eu-west-2', 'aws-0-us-west-1', 'aws-0-sa-east-1',
  ].map((entry, idx) => (idx === 0 ? entry : `postgresql://postgres.${ref}:${enc}@${entry}.pooler.supabase.com:6543/postgres`));

  for (const candidate of candidates) {
    const probe = new pg.Pool({
      connectionString: candidate,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 5_000,
      max: 1,
    });
    try {
      await probe.query('SELECT 1');
      await probe.end();
      return candidate;
    } catch (_) {
      try { await probe.end(); } catch { /* ignore */ }
    }
  }
  return null;
}
