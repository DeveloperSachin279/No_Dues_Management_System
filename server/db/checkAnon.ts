/** Final anon-block check after grant revocation (crash-safe). */
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), 'server', '.env'), override: false });

async function attempt(op: () => Promise<any>, label: string): Promise<void> {
  try {
    const res = await op();
    console.log(`${label} → ${res.error ? `REJECTED (${(res.error as any).code}: ${res.error.message})` : `ALLOWED rows=${res.data?.length} ${JSON.stringify(res.data)}`}`);
  } catch (err: any) {
    console.log(`${label} → REJECTED-THROW (${err.code || err.status || 'ERR'}: ${err.message})`);
  }
}

const anon = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);
await attempt(() => anon.from('students').select('enrollment_number,full_name').limit(2), 'anon READ students');
await attempt(() => anon.from('students').insert({ enrollment_number: 'HACK' }), 'anon WRITE students');
await attempt(() => anon.from('users').select('password_hash').limit(1), 'anon READ password hashes');
await attempt(() => anon.from('audit_logs').delete().eq('id', 'x'), 'anon DELETE audit');

const svc = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
await attempt(() => svc.from('students').select('enrollment_number').limit(1), 'service READ students');
