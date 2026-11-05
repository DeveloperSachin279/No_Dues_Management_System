import { PostgresAdapter } from './adapters/postgres.js';
import { resolveSupabaseConnectionString } from './resolveConnection.js';
import '../config/env.js';

/**
 * Singleton database handle for the whole backend.
 * Production driver: Supabase PostgreSQL (service-role connection string).
 * Connection string precedence:
 *   1. DATABASE_URL env (full postgres:// URI, recommended — pooler or direct)
 *   2. Composed from SUPABASE_URL + SUPABASE_DB_PASSWORD (local dev convenience)
 */
export const db = new PostgresAdapter();

let initPromise: Promise<void> | null = null;

export async function initDb(): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const connectionString = await resolveSupabaseConnectionString();

    if (!connectionString) {
      throw new Error(
        'No database connection configured. Provide DATABASE_URL (postgres:// URI from Supabase → ' +
        'Project Settings → Database → Connection string) or SUPABASE_DB_PASSWORD in server/.env'
      );
    }

    await db.init(connectionString);
  })();

  return initPromise;
}

export type Db = PostgresAdapter;
export default db;
