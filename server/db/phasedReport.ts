/** Phase 1 final verification — data integrity + security posture on live Supabase. */
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), 'server', '.env'), override: false });

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
try {
  const c = async (sql: string) => (await pool.query(sql)).rows[0].n;
  const counts: any = {};
  for (const t of ['users','user_roles','faculty_profiles','students','subjects','sections','faculty_subject_assignments','tg_section_assignments','tg_student_assignments','eligibility_policies','eligibility_policy_versions','subject_clearances','tg_clearances','hod_approvals','eligibility_results']) {
    counts[t] = await c(`SELECT COUNT(*)::int AS n FROM ${t}`);
  }
  console.log('Row counts:', JSON.stringify(counts, null, 2));

  // distribution checks
  const tgs = await pool.query(`
    SELECT fp.employee_id, COUNT(*) FILTER (WHERE r.name='FACULTY') AS faculty, COUNT(*) FILTER (WHERE r.name='TG') AS tg
    FROM user_roles ur
    JOIN users u ON u.id = ur.user_id
    JOIN faculty_profiles fp ON fp.user_id = u.id
    JOIN roles r ON r.id = ur.role_id
    JOIN roles r2 ON r2.id = ur.role_id
    WHERE r.name IN ('FACULTY','TG') AND u.status='ACTIVE'
    GROUP BY fp.employee_id, ur.user_id
    HAVING COUNT(*) FILTER (WHERE r.name='FACULTY') > 0 AND COUNT(*) FILTER (WHERE r.name='TG') > 0
  `);
  console.log('Dual-role (faculty+TG) users:', tgs.rows.map((r: any) => r.employee_id).join(', ') || 'none');

  const sec = await pool.query(`SELECT s.name, COUNT(st.id) AS students FROM sections s LEFT JOIN students st ON st.section_id=s.id GROUP BY s.name`);
  console.log('Section sizes:', sec.rows.map((r: any) => `${r.name}=${r.students}`).join(', '));

  // security: anon key must NOT read seeded student data
  const url = process.env.SUPABASE_URL!;
  const anonKey = process.env.SUPABASE_ANON_KEY!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  if (anonKey && serviceKey) {
    const anon = createClient(url, anonKey);
    const { data: anonData, error: anonErr } = await anon.from('students').select('count');
    const svc = createClient(url, serviceKey);
    const { data: svcData, error: svcErr } = await svc.from('students').select('enrollment_number', { count: 'exact' }).limit(3);
    console.log('Anon read attempt →', anonErr ? `BLOCKED (${(anonErr as any).message})` : `LEAKED ${JSON.stringify(anonData)}`);
    console.log('Service read →', svcErr ? `ERR ${svcErr.message}` : `OK ${JSON.stringify(svcData)}`);
  }
} finally {
  await pool.end();
}
