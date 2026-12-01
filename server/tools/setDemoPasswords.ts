import pg from 'pg';
import bcrypt from 'bcryptjs';
import '../config/env.js';

const p = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

try {
  const hodHash = bcrypt.hashSync('Hod@2026!', 10);
  const facHash = bcrypt.hashSync('Fac@2026!', 10);
  const studentHash = bcrypt.hashSync('Student@2026!', 10);

  await p.query("UPDATE users SET password_hash = $1, must_change_password = false WHERE username = 'hod.sistec'", [hodHash]);
  await p.query("UPDATE users SET password_hash = $1, must_change_password = false WHERE username LIKE 'sistec-f%'", [facHash]);
  await p.query("UPDATE users SET password_hash = $1, must_change_password = false WHERE username = '0187as241120'", [studentHash]);
  // Also set for all other students
  await p.query("UPDATE users SET password_hash = $1, must_change_password = false WHERE username LIKE '0187%'", [studentHash]);

  console.log('✓ Passwords configured cleanly:');
  console.log('  HOD: hod.sistec -> Hod@2026!');
  console.log('  Faculty: sistec-f01..f06 -> Fac@2026!');
  console.log('  Sachin Lodhi: 0187as241120 -> Student@2026!');
  console.log('  All other students -> Student@2026!');
} finally {
  await p.end();
}

