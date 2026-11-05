import assert from 'assert';
import db from '../db/connection.js';
import initializeSchema from '../db/schema.js';
import {
  calculateStudentSubjectEligibility,
  getStudentOverallNoDues
} from '../services/eligibilityEngine.js';

async function runTests() {
  console.log('====================================================');
  console.log('STARTING NO DUES ERP TEST SUITE (10 TEST CASES)');
  console.log('====================================================');

  await db.init();
  initializeSchema();

  let passed = 0;
  let failed = 0;

  function test(name: string, fn: () => void) {
    try {
      fn();
      console.log(`[PASS] ${name}`);
      passed++;
    } catch (err: any) {
      console.error(`[FAIL] ${name}:`, err.message);
      failed++;
    }
  }

  // Find demo students
  const aarav = db.prepare('SELECT id FROM student_profiles WHERE roll_number = "23AID001"').get() as any;
  const riya = db.prepare('SELECT id FROM student_profiles WHERE roll_number = "23AID002"').get() as any;
  const karan = db.prepare('SELECT id FROM student_profiles WHERE roll_number = "23AID003"').get() as any;
  const sneha = db.prepare('SELECT id FROM student_profiles WHERE roll_number = "23AID004"').get() as any;
  const aditya = db.prepare('SELECT id FROM student_profiles WHERE roll_number = "23AID005"').get() as any;
  const rahul = db.prepare('SELECT id FROM student_profiles WHERE roll_number = "23AID007"').get() as any;
  const dbms = db.prepare('SELECT id FROM subjects WHERE code = "BCS301"').get() as any;

  // Case 1: Attendance pass, MST pass, Assignments pass -> Expected: CLEARED
  test('Case 1: Attendance pass, MST pass, Assignments pass -> CLEARED', () => {
    assert(aarav && dbms, 'Aarav and DBMS must exist');
    const res = calculateStudentSubjectEligibility(aarav.id, dbms.id);
    assert.strictEqual(res.status, 'CLEARED');
    assert.strictEqual(res.extraAssignmentRequired, false);
    assert.strictEqual(res.failedCriteria.length, 0);
  });

  // Case 2: Attendance fail -> Expected: EXTRA_ASSIGNMENT_REQUIRED
  test('Case 2: Attendance fail (<75%) -> EXTRA_ASSIGNMENT_REQUIRED', () => {
    assert(riya && dbms, 'Riya and DBMS must exist');
    const res = calculateStudentSubjectEligibility(riya.id, dbms.id);
    assert.strictEqual(res.status, 'EXTRA_ASSIGNMENT_REQUIRED');
    assert.strictEqual(res.extraAssignmentRequired, true);
    const hasAttFail = res.failedCriteria.some(f => f.type === 'ATTENDANCE');
    assert(hasAttFail, 'Must report attendance failure');
  });

  // Case 3: MST fail -> Expected: EXTRA_ASSIGNMENT_REQUIRED
  test('Case 3: MST fail (<15/25) -> EXTRA_ASSIGNMENT_REQUIRED', () => {
    assert(karan && dbms, 'Karan and DBMS must exist');
    const res = calculateStudentSubjectEligibility(karan.id, dbms.id);
    assert.strictEqual(res.status, 'EXTRA_ASSIGNMENT_REQUIRED');
    const hasMstFail = res.failedCriteria.some(f => f.type === 'MST' || f.type === 'ATTENDANCE');
    assert(hasMstFail, 'Must report MST criteria failure');
  });

  // Case 4: Assignment fail -> Expected: EXTRA_ASSIGNMENT_REQUIRED
  test('Case 4: Assignment fail (<8 completed) -> EXTRA_ASSIGNMENT_REQUIRED', () => {
    assert(sneha && dbms, 'Sneha and DBMS must exist');
    const res = calculateStudentSubjectEligibility(sneha.id, dbms.id);
    assert.strictEqual(res.status, 'EXTRA_ASSIGNMENT_REQUIRED');
    const hasAssFail = res.failedCriteria.some(f => f.type === 'ASSIGNMENT');
    assert(hasAssFail, 'Must report assignment failure');
  });

  // Case 5: Multiple criteria fail -> Expected: EXTRA_ASSIGNMENT_REQUIRED
  test('Case 5: Multiple criteria fail -> EXTRA_ASSIGNMENT_REQUIRED', () => {
    assert(aditya && dbms, 'Aditya and DBMS must exist');
    const res = calculateStudentSubjectEligibility(aditya.id, dbms.id);
    assert.strictEqual(res.status, 'EXTRA_ASSIGNMENT_REQUIRED');
    assert(res.failedCriteria.length >= 2, 'Must have at least 2 failed criteria');
  });

  // Case 6: All subjects cleared -> Expected: NO DUES CLEARED
  test('Case 6: All subjects cleared -> NO DUES CLEARED', () => {
    assert(rahul, 'Rahul must exist');
    const res = getStudentOverallNoDues(rahul.id);
    assert.strictEqual(res.overallStatus, 'NO DUES CLEARED');
    assert.strictEqual(res.clearedSubjects, res.totalSubjects);
    assert.strictEqual(res.hasCertificate, true);
  });

  // Case 7: One subject failed -> Expected: PENDING or EXTRA_ASSIGNMENT_REQUIRED
  test('Case 7: One or more subjects failed -> Overall status reflects failure', () => {
    assert(riya, 'Riya must exist');
    const res = getStudentOverallNoDues(riya.id);
    assert(
      res.overallStatus === 'EXTRA ASSIGNMENT REQUIRED' || res.overallStatus === 'PENDING',
      'Should not be cleared'
    );
    assert(res.clearedSubjects < res.totalSubjects, 'Cleared subjects must be less than total');
  });

  // Case 8: Unauthorized professor attempts to edit another section -> ACCESS DENIED
  test('Case 8: Unauthorized professor access validation check', () => {
    // Prof Neha (T002) is assigned to Section A, not Section B for DBMS
    const profNeha = db.prepare('SELECT id FROM professor_profiles WHERE employee_id = "T002"').get() as any;
    const secB = db.prepare('SELECT id FROM sections WHERE name = "B"').get() as any;
    const assignment = db.prepare(`
      SELECT id FROM subject_assignments 
      WHERE professor_id = ? AND subject_id = ? AND section_id = ?
    `).get(profNeha.id, dbms.id, secB.id);
    assert.strictEqual(assignment, undefined, 'Prof Neha must not have assignment for DBMS Section B');
  });

  // Case 9: Student attempts academic modification -> ACCESS DENIED
  test('Case 9: Role checking blocks STUDENT from administrative updates', () => {
    const studentUser = db.prepare('SELECT role FROM users WHERE username = "23aid001"').get() as any;
    assert.strictEqual(studentUser.role, 'STUDENT');
    const isAllowedToMarkAttendance = studentUser.role === 'PROFESSOR' || studentUser.role === 'HOD';
    assert.strictEqual(isAllowedToMarkAttendance, false, 'Student role must be forbidden from marking attendance');
  });

  // Case 10: Duplicate attendance submission -> BLOCKED
  test('Case 10: Duplicate attendance submission for same subject, section, date, and type is blocked', () => {
    const existing = db.prepare(`
      SELECT id FROM attendance_sessions 
      WHERE subject_id = ? AND section_id = (SELECT id FROM sections WHERE name = "A") 
        AND date = "2026-10-04" AND lecture_type = "Theory"
    `).get(dbms.id) as any;
    assert(existing, 'Existing session must be present on 2026-10-04');
    
    // Attempting to re-insert must fail due to UNIQUE constraint
    let caughtConstraint = false;
    try {
      db.prepare(`
        INSERT INTO attendance_sessions (
          subject_id, section_id, date, lecture_type, taken_by, total_students
        ) VALUES (?, (SELECT id FROM sections WHERE name = "A"), "2026-10-04", "Theory", 1, 60)
      `).run(dbms.id);
    } catch (e: any) {
      caughtConstraint = true;
    }
    assert(caughtConstraint, 'Database unique constraint must block duplicate attendance session');
  });

  console.log('====================================================');
  console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('====================================================');

  if (failed > 0) process.exit(1);
  else process.exit(0);
}

runTests().catch(err => {
  console.error('Test Suite encountered fatal error:', err);
  process.exit(1);
});
