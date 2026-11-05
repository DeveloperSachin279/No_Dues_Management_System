import * as XLSX from 'xlsx';
import db from '../db/connection.js';
import { calculateStudentSubjectEligibility } from './eligibilityEngine.js';

export interface ValidationResult<T = any> {
  totalRows: number;
  validRows: number;
  errorRows: number;
  duplicateRows: number;
  rows: Array<T & {
    rowNumber: number;
    isValid: boolean;
    errors: string[];
    isDuplicate?: boolean;
  }>;
}

export class ExcelService {
  /**
   * Generates a template XLSX buffer
   */
  static generateTemplate(type: 'attendance' | 'students' | 'mst'): Buffer {
    const wb = XLSX.utils.book_new();

    if (type === 'attendance') {
      const data = [
        ['Roll Number', 'Student Name', 'Subject Code', 'Section', 'Date', 'Lecture Type', 'Status'],
        ['23AID001', 'Aarav Sharma', 'BCS301', 'A', '2026-10-04', 'Theory', 'Present'],
        ['23AID002', 'Riya Singh', 'BCS301', 'A', '2026-10-04', 'Theory', 'Absent'],
        ['23AID003', 'Karan Patel', 'BCS301', 'A', '2026-10-04', 'Theory', 'Present'],
        ['23AID004', 'Sneha Gupta', 'BCS301', 'A', '2026-10-04', 'Theory', 'Present'],
        ['23AID005', 'Aditya Jain', 'BCS301', 'A', '2026-10-04', 'Theory', 'Absent'],
      ];
      const ws = XLSX.utils.aoa_to_sheet(data);
      XLSX.utils.book_append_sheet(wb, ws, 'Attendance_Template');
    } else if (type === 'students') {
      const data = [
        ['Roll Number', 'Full Name', 'Email', 'Phone', 'Department Code', 'Section Name', 'Semester Number'],
        ['23AID050', 'Vikram Malhotra', 'vikram.m@college.edu', '9876543210', 'AI&DS', 'A', 3],
        ['23AID051', 'Divya Nair', 'divya.n@college.edu', '9876543211', 'AI&DS', 'A', 3],
      ];
      const ws = XLSX.utils.aoa_to_sheet(data);
      XLSX.utils.book_append_sheet(wb, ws, 'Students_Template');
    } else if (type === 'mst') {
      const data = [
        ['Roll Number', 'Student Name', 'Subject Code', 'MST Name', 'Marks Obtained', 'Max Marks', 'Date'],
        ['23AID001', 'Aarav Sharma', 'BCS301', 'MST 1', 20, 25, '2026-09-15'],
        ['23AID002', 'Riya Singh', 'BCS301', 'MST 1', 14, 25, '2026-09-15'],
      ];
      const ws = XLSX.utils.aoa_to_sheet(data);
      XLSX.utils.book_append_sheet(wb, ws, 'MST_Marks_Template');
    }

    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  }

  /**
   * Validates Attendance Excel data
   */
  static validateAttendanceExcel(
    fileBuffer: Buffer,
    actor: { id: number; role: string; profileId?: number }
  ): ValidationResult {
    const wb = XLSX.read(fileBuffer, { type: 'buffer' });
    const sheetName = wb.SheetNames[0];
    const sheet = wb.Sheets[sheetName];
    const rawData = XLSX.utils.sheet_to_json<any>(sheet);

    const results: any[] = [];
    let validCount = 0;
    let errorCount = 0;
    let duplicateCount = 0;

    const seenInSheet = new Set<string>();

    rawData.forEach((row, idx) => {
      const rowNum = idx + 2; // +1 for 0-index, +1 for header
      const errors: string[] = [];
      let isDuplicate = false;

      const rollNumber = String(row['Roll Number'] || row['roll_number'] || '').trim();
      const subjectCode = String(row['Subject Code'] || row['subject_code'] || '').trim();
      const sectionName = String(row['Section'] || row['section'] || '').trim().toUpperCase();
      const date = String(row['Date'] || row['date'] || '').trim();
      const lectureType = String(row['Lecture Type'] || row['lecture_type'] || 'Theory').trim();
      const statusRaw = String(row['Status'] || row['status'] || '').trim().toUpperCase();

      // Validate required columns
      if (!rollNumber) errors.push('Roll Number is required');
      if (!subjectCode) errors.push('Subject Code is required');
      if (!sectionName) errors.push('Section is required');
      if (!date) errors.push('Date is required');

      const validStatuses = ['PRESENT', 'ABSENT', 'LEAVE'];
      if (!validStatuses.includes(statusRaw)) {
        errors.push(`Invalid Status "${statusRaw}". Allowed: Present, Absent, Leave`);
      }

      // Check student existence
      let student = null;
      if (rollNumber) {
        student = db.prepare('SELECT id, full_name, section_id FROM student_profiles WHERE roll_number = ?').get(rollNumber) as any;
        if (!student) {
          errors.push(`Student with Roll Number "${rollNumber}" not found in database`);
        }
      }

      // Check subject existence
      let subject = null;
      if (subjectCode) {
        subject = db.prepare('SELECT id, code, name FROM subjects WHERE code = ?').get(subjectCode) as any;
        if (!subject) {
          errors.push(`Subject with Code "${subjectCode}" not found`);
        }
      }

      // Check section existence
      let section = null;
      if (sectionName) {
        section = db.prepare('SELECT id, name FROM sections WHERE name = ?').get(sectionName) as any;
        if (!section) {
          errors.push(`Section "${sectionName}" not found`);
        }
      }

      // Check professor permission if actor is PROFESSOR
      if (actor.role === 'PROFESSOR' && subject && section) {
        const assignment = db.prepare(`
          SELECT id FROM subject_assignments 
          WHERE professor_id = ? AND subject_id = ? AND section_id = ?
        `).get(actor.profileId, subject.id, section.id);

        if (!assignment) {
          errors.push(`Unauthorized: You are not assigned to teach ${subjectCode} Section ${sectionName}`);
        }
      }

      // Duplicate check within sheet
      const sheetKey = `${rollNumber}_${subjectCode}_${sectionName}_${date}_${lectureType}`;
      if (seenInSheet.has(sheetKey)) {
        isDuplicate = true;
        errors.push('Duplicate entry for this student, subject, date, and lecture type within this sheet');
      } else {
        seenInSheet.add(sheetKey);
      }

      const isValid = errors.length === 0;
      if (isValid) {
        validCount++;
      } else {
        errorCount++;
        if (isDuplicate) duplicateCount++;
      }

      results.push({
        rowNumber: rowNum,
        rollNumber,
        studentName: student?.full_name || row['Student Name'] || '',
        subjectCode,
        subjectName: subject?.name || '',
        subjectId: subject?.id,
        sectionName,
        sectionId: section?.id,
        studentId: student?.id,
        date,
        lectureType,
        status: statusRaw,
        isValid,
        errors,
        isDuplicate
      });
    });

    return {
      totalRows: rawData.length,
      validRows: validCount,
      errorRows: errorCount,
      duplicateRows: duplicateCount,
      rows: results
    };
  }

  /**
   * Commits validated attendance rows inside an atomic transaction
   */
  static commitAttendance(
    validRows: any[],
    actor: { id: number; name: string; role: string }
  ): { committedSessions: number; committedRecords: number } {
    // Group rows by session (subjectId + sectionId + date + lectureType)
    const sessionMap = new Map<string, any[]>();
    for (const row of validRows) {
      const key = `${row.subjectId}_${row.sectionId}_${row.date}_${row.lectureType}`;
      if (!sessionMap.has(key)) {
        sessionMap.set(key, []);
      }
      sessionMap.get(key)!.push(row);
    }

    const affectedSubjectStudents = new Set<string>();

    const commitTx = db.transaction(() => {
      let sessionsCount = 0;
      let recordsCount = 0;

      for (const [key, rows] of sessionMap.entries()) {
        const first = rows[0];
        // Check if session exists or create it
        let session = db.prepare(`
          SELECT id FROM attendance_sessions 
          WHERE subject_id = ? AND section_id = ? AND date = ? AND lecture_type = ?
        `).get(first.subjectId, first.sectionId, first.date, first.lectureType) as any;

        let sessionId: number;
        if (session) {
          sessionId = session.id;
        } else {
          const insertRes = db.prepare(`
            INSERT INTO attendance_sessions (
              subject_id, section_id, date, lecture_type, taken_by,
              total_students, present_count, absent_count, leave_count
            ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0)
          `).run(first.subjectId, first.sectionId, first.date, first.lectureType, actor.id);
          sessionId = Number(insertRes.lastInsertRowid);
          sessionsCount++;
        }

        // Insert or update individual student attendance records
        for (const row of rows) {
          const existing = db.prepare(`
            SELECT id, status FROM attendance_records WHERE session_id = ? AND student_id = ?
          `).get(sessionId, row.studentId) as any;

          if (existing) {
            if (existing.status !== row.status) {
              db.prepare(`
                UPDATE attendance_records 
                SET status = ?, updated_at = CURRENT_TIMESTAMP 
                WHERE id = ?
              `).run(row.status, existing.id);

              // Log edit history
              db.prepare(`
                INSERT INTO attendance_edit_history (
                  attendance_record_id, student_id, session_id,
                  old_status, new_status, changed_by, reason
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
              `).run(existing.id, row.studentId, sessionId, existing.status, row.status, actor.id, 'Excel Bulk Import Update');
            }
          } else {
            db.prepare(`
              INSERT INTO attendance_records (session_id, student_id, status)
              VALUES (?, ?, ?)
            `).run(sessionId, row.studentId, row.status);
            recordsCount++;
          }

          affectedSubjectStudents.add(`${row.studentId}_${row.subjectId}`);
        }

        // Recalculate session totals
        const counts = db.prepare(`
          SELECT 
            COUNT(*) as total,
            SUM(CASE WHEN status = 'PRESENT' THEN 1 ELSE 0 END) as present,
            SUM(CASE WHEN status = 'ABSENT' THEN 1 ELSE 0 END) as absent,
            SUM(CASE WHEN status = 'LEAVE' THEN 1 ELSE 0 END) as leave
          FROM attendance_records WHERE session_id = ?
        `).get(sessionId) as any;

        db.prepare(`
          UPDATE attendance_sessions 
          SET total_students = ?, present_count = ?, absent_count = ?, leave_count = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(counts.total, counts.present, counts.absent, counts.leave, sessionId);
      }

      // Recalculate eligibility for all affected students in their subjects
      for (const item of affectedSubjectStudents) {
        const [studentIdStr, subjectIdStr] = item.split('_');
        calculateStudentSubjectEligibility(Number(studentIdStr), Number(subjectIdStr));
      }

      // Log Audit Entry
      db.prepare(`
        INSERT INTO audit_logs (
          action, user_id, user_name, role, entity, entity_id,
          new_value, reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'EXCEL_ATTENDANCE_IMPORT',
        actor.id,
        actor.name,
        actor.role,
        'attendance_sessions',
        'BULK',
        JSON.stringify({ recordsCommitted: recordsCount }),
        `Bulk Excel attendance import of ${validRows.length} rows`
      );

      return { committedSessions: sessionsCount, committedRecords: recordsCount };
    });

    return commitTx();
  }

  /**
   * Validates Students Excel
   */
  static validateStudentsExcel(fileBuffer: Buffer): ValidationResult {
    const wb = XLSX.read(fileBuffer, { type: 'buffer' });
    const sheetName = wb.SheetNames[0];
    const sheet = wb.Sheets[sheetName];
    const rawData = XLSX.utils.sheet_to_json<any>(sheet);

    const results: any[] = [];
    let validCount = 0;
    let errorCount = 0;
    let duplicateCount = 0;

    const seenInSheet = new Set<string>();

    rawData.forEach((row, idx) => {
      const rowNum = idx + 2;
      const errors: string[] = [];
      let isDuplicate = false;

      const rollNumber = String(row['Roll Number'] || row['roll_number'] || '').trim().toUpperCase();
      const fullName = String(row['Full Name'] || row['name'] || '').trim();
      const email = String(row['Email'] || row['email'] || '').trim().toLowerCase();
      const phone = String(row['Phone'] || row['phone'] || '').trim();
      const deptCode = String(row['Department Code'] || row['department'] || '').trim().toUpperCase();
      const sectionName = String(row['Section Name'] || row['section'] || '').trim().toUpperCase();
      const semNum = Number(row['Semester Number'] || row['semester'] || 3);

      if (!rollNumber) errors.push('Roll Number is required');
      if (!fullName) errors.push('Full Name is required');
      if (!email) errors.push('Email is required');

      // Check existing in DB
      if (rollNumber) {
        const existingStudent = db.prepare('SELECT id FROM student_profiles WHERE roll_number = ?').get(rollNumber);
        if (existingStudent) {
          isDuplicate = true;
          errors.push(`Roll Number "${rollNumber}" already exists in the system`);
        }
      }

      if (email) {
        const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
        if (existingUser) {
          isDuplicate = true;
          errors.push(`Email "${email}" is already registered`);
        }
      }

      let department = null;
      if (deptCode) {
        department = db.prepare('SELECT id FROM departments WHERE code = ?').get(deptCode) as any;
        if (!department) {
          errors.push(`Department code "${deptCode}" does not exist`);
        }
      }

      let section = null;
      if (sectionName) {
        section = db.prepare('SELECT id FROM sections WHERE name = ?').get(sectionName) as any;
        if (!section) {
          errors.push(`Section "${sectionName}" does not exist`);
        }
      }

      if (seenInSheet.has(rollNumber)) {
        isDuplicate = true;
        errors.push(`Duplicate Roll Number "${rollNumber}" in this file`);
      } else if (rollNumber) {
        seenInSheet.add(rollNumber);
      }

      const isValid = errors.length === 0;
      if (isValid) {
        validCount++;
      } else {
        errorCount++;
        if (isDuplicate) duplicateCount++;
      }

      results.push({
        rowNumber: rowNum,
        rollNumber,
        fullName,
        email,
        phone,
        departmentId: department?.id,
        deptCode,
        sectionId: section?.id,
        sectionName,
        semesterId: semNum,
        isValid,
        errors,
        isDuplicate
      });
    });

    return {
      totalRows: rawData.length,
      validRows: validCount,
      errorRows: errorCount,
      duplicateRows: duplicateCount,
      rows: results
    };
  }
}

export default ExcelService;
