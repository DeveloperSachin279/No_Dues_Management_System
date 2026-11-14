/**
 * Generates the master-data onboarding workbook template.
 *
 *   npm run db:onboard:template
 *   npm run db:onboard:template -- --out=docs/templates/my-template.xlsx
 *
 * The template contains headers and instructions only — no sample students or
 * faculty, so it cannot accidentally load demo rows into production.
 */
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';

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

const output = path.resolve(
  process.cwd(),
  arg('out') || path.join('docs', 'templates', 'master-data-template.xlsx')
);

const workbook = XLSX.utils.book_new();

function addSheet(name: string, rows: Array<Array<string | number>>, widths: number[]): void {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!cols'] = widths.map((width) => ({ wch: width }));
  XLSX.utils.book_append_sheet(workbook, sheet, name);
}

addSheet('Settings', [
  ['Setting', 'Value'],
  ['Department Code', ''],
  ['Department Name', ''],
  ['Session', ''],
  ['Semester', ''],
  ['Min Attendance Pct', 75],
  ['Min MST Marks', 15],
  ['Max MST Marks', 25],
  ['Required Assignments', 8],
  ['Assignment Completion Pct', 100],
  ['MST Calc Method', 'BEST'],
], [34, 44]);

addSheet('HOD', [
  ['Full Name', 'Username', 'Email'],
], [30, 24, 36]);

addSheet('Faculty', [
  ['Employee ID', 'Full Name', 'Email', 'Designation', 'Roles', 'TG Sections', 'Status'],
], [16, 30, 36, 26, 18, 18, 12]);

addSheet('Sections', [
  ['Section', 'Semester', 'Session'],
], [16, 12, 16]);

addSheet('Subjects', [
  ['Subject Code', 'Subject Name', 'Credits', 'Semester', 'Session'],
], [18, 40, 10, 12, 16]);

addSheet('Assignments', [
  ['Subject Code', 'Section', 'Employee ID'],
], [18, 14, 18]);

addSheet('Students', [
  ['Enrollment Number', 'Full Name', 'Email', 'Phone', 'Section', 'Status'],
], [22, 30, 36, 16, 12, 12]);

addSheet('Instructions', [
  ['No Dues Management System — Master Data Onboarding'],
  [''],
  ['This workbook is the single source of truth for the initial institutional setup.'],
  ['It creates users, profiles, subjects, sections and teaching/TG assignments only.'],
  ['Academic marks must be uploaded later from faculty/TG workbooks.'],
  [''],
  ['Rules'],
  ['1. Fill every required value. Do not rename sheet names or header cells.'],
  ['2. Settings must define Department Code, Department Name, Session (e.g. 2026-27) and Semester (1-10).'],
  ['3. Exactly one HOD row is required. Username must be unique.'],
  ['4. Roles: use FACULTY and/or TG separated by a comma. TG role requires TG Sections.'],
  ['5. Sections: A, B, ... (unique per workbook). Semester/Session default to Settings when blank.'],
  ['6. Subject Code must be unique. Credits default to 3.'],
  ['7. Assignments: one faculty owner per Subject Code + Section. Every reference must exist.'],
  ['8. Students: Enrollment Number and Section are required. Email is optional but must be unique.'],
  ['9. Duplicate enrollments, employee IDs, emails or usernames are rejected.'],
  ['10. Unknown columns with data are rejected — no silent data loss.'],
  [''],
  ['Workflow'],
  ['npm run db:backup'],
  ['npm run db:reset -- --confirm=RESET-DEMO-DATA'],
  ['npm run db:onboard -- --file docs/templates/master-data-template.xlsx --password "<12+ char temporary password>" --dry-run'],
  ['npm run db:onboard -- --file docs/templates/master-data-template.xlsx --password "<12+ char temporary password>"'],
  [''],
  ['Every account is forced to change its temporary password at first login.'],
], [100]);

fs.mkdirSync(path.dirname(output), { recursive: true });
XLSX.writeFile(workbook, output);
console.log(`✓ Master-data template written: ${output}`);
