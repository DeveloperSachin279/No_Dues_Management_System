# NO DUES MANAGEMENT SYSTEM - SYSTEM ARCHITECTURE & TECHNICAL SPECIFICATION

## 1. System Overview & Architecture
The **No Dues Management System** is an enterprise-grade academic ERP platform engineered for engineering institutions to automate, enforce, and audit the academic clearance lifecycle across departments, professors, and students.

### High-Level Architecture Diagram
```
┌─────────────────────────────────────────────────────────────────────────────┐
│                             CLIENT LAYER (Vite + React 18 + TS)             │
│  ┌───────────────────────┐  ┌─────────────────────────┐  ┌────────────────┐ │
│  │       HOD Panel       │  │     Professor Panel     │  │  Student Panel │ │
│  │ (Admin, Teachers,     │  │ (Attendance, MST,       │  │ (Read-Only     │ │
│  │  Subjects, Excel,     │  │  Assignments, Criteria, │  │  Status, Dues, │ │
│  │  Reports, Audit Logs) │  │  Excel Upload, Reports) │  │  Certificates) │ │
│  └───────────┬───────────┘  └────────────┬────────────┘  └────────┬───────┘ │
└──────────────┼───────────────────────────┼────────────────────────┼─────────┘
               │                           │                        │
               ▼                           ▼                        ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                           SECURE REST API (Express.js)                      │
│   ├── JWT Auth & Role Middleware (HOD / Professor / Student Guards)         │
│   ├── Business Controllers (/auth, /hod, /professor, /student, /excel, etc.)│
│   └── Input Sanitization & Validation (Zod-like schema enforcement)         │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                            CORE BUSINESS ENGINES                            │
│  ┌─────────────────────────┐ ┌───────────────────────┐ ┌──────────────────┐ │
│  │   Eligibility Engine    │ │  Audit Logging Engine │ │  Excel Processor │ │
│  │  (Attendance, MST,      │ │ (Immutable changelog  │ │ (3-Step preview, │ │
│  │   Assignments -> Extra) │ │  for academic records)│ │  strict validate)│ │
│  └─────────────────────────┘ └───────────────────────┘ └──────────────────┘ │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                 RELATIONAL DATABASE LAYER (SQLite / ACID Compliant)         │
│  - Foreign Key Constraints ON                                               │
│  - Atomic Transactions for Excel Bulk Imports & Recalculations              │
│  - Indexed on roll_number, employee_id, subject_id, section_id, date        │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Complete Relational Database Schema

### Entity Relationship & Table Definitions

1. **`users`**
   - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
   - `username`: TEXT UNIQUE NOT NULL
   - `email`: TEXT UNIQUE NOT NULL
   - `password_hash`: TEXT NOT NULL
   - `role`: TEXT CHECK(role IN ('HOD', 'PROFESSOR', 'STUDENT')) NOT NULL
   - `status`: TEXT CHECK(status IN ('ACTIVE', 'INACTIVE')) DEFAULT 'ACTIVE'
   - `created_at`: DATETIME DEFAULT CURRENT_TIMESTAMP
   - `updated_at`: DATETIME DEFAULT CURRENT_TIMESTAMP

2. **`departments`**
   - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
   - `code`: TEXT UNIQUE NOT NULL (e.g. 'CSE', 'AI&DS')
   - `name`: TEXT NOT NULL

3. **`academic_sessions`**
   - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
   - `session_name`: TEXT UNIQUE NOT NULL (e.g. '2026-27')
   - `is_active`: INTEGER DEFAULT 1

4. **`semesters`**
   - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
   - `semester_number`: INTEGER NOT NULL (e.g. 1 to 8)
   - `name`: TEXT NOT NULL (e.g. 'Semester 3')

5. **`sections`**
   - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
   - `department_id`: INTEGER REFERENCES departments(id)
   - `semester_id`: INTEGER REFERENCES semesters(id)
   - `name`: TEXT NOT NULL (e.g. 'A', 'B')
   - UNIQUE(department_id, semester_id, name)

6. **`hod_profiles`**
   - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
   - `user_id`: INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE
   - `full_name`: TEXT NOT NULL
   - `employee_id`: TEXT UNIQUE NOT NULL
   - `department_id`: INTEGER REFERENCES departments(id)
   - `phone`: TEXT

7. **`professor_profiles`**
   - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
   - `user_id`: INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE
   - `full_name`: TEXT NOT NULL
   - `employee_id`: TEXT UNIQUE NOT NULL
   - `designation`: TEXT NOT NULL
   - `department_id`: INTEGER REFERENCES departments(id)
   - `phone`: TEXT
   - `status`: TEXT CHECK(status IN ('ACTIVE', 'INACTIVE')) DEFAULT 'ACTIVE'

8. **`subjects`**
   - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
   - `code`: TEXT UNIQUE NOT NULL (e.g. 'BCS301')
   - `name`: TEXT NOT NULL (e.g. 'Database Management Systems')
   - `department_id`: INTEGER REFERENCES departments(id)
   - `semester_id`: INTEGER REFERENCES semesters(id)
   - `academic_session_id`: INTEGER REFERENCES academic_sessions(id)
   - `credits`: INTEGER DEFAULT 3
   - `status`: TEXT CHECK(status IN ('ACTIVE', 'INACTIVE')) DEFAULT 'ACTIVE'

9. **`subject_assignments`** (Maps Professors to Subjects and Sections)
   - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
   - `subject_id`: INTEGER REFERENCES subjects(id) ON DELETE CASCADE
   - `professor_id`: INTEGER REFERENCES professor_profiles(id) ON DELETE CASCADE
   - `section_id`: INTEGER REFERENCES sections(id) ON DELETE CASCADE
   - UNIQUE(subject_id, section_id, professor_id)

10. **`student_profiles`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `user_id`: INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE
    - `roll_number`: TEXT UNIQUE NOT NULL
    - `full_name`: TEXT NOT NULL
    - `email`: TEXT NOT NULL
    - `phone`: TEXT
    - `department_id`: INTEGER REFERENCES departments(id)
    - `section_id`: INTEGER REFERENCES sections(id)
    - `semester_id`: INTEGER REFERENCES semesters(id)
    - `academic_session_id`: INTEGER REFERENCES academic_sessions(id)
    - `status`: TEXT CHECK(status IN ('ACTIVE', 'INACTIVE')) DEFAULT 'ACTIVE'

11. **`student_enrollments`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `student_id`: INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE
    - `subject_id`: INTEGER REFERENCES subjects(id) ON DELETE CASCADE
    - `section_id`: INTEGER REFERENCES sections(id)
    - `semester_id`: INTEGER REFERENCES semesters(id)
    - `academic_session_id`: INTEGER REFERENCES academic_sessions(id)
    - `enrollment_date`: DATE DEFAULT CURRENT_DATE
    - UNIQUE(student_id, subject_id)

12. **`subject_criteria`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `subject_id`: INTEGER UNIQUE REFERENCES subjects(id) ON DELETE CASCADE
    - `min_attendance_pct`: REAL DEFAULT 75.0
    - `min_mst_marks`: REAL DEFAULT 15.0
    - `max_mst_marks`: REAL DEFAULT 25.0
    - `required_assignments`: INTEGER DEFAULT 8
    - `mst_calc_method`: TEXT CHECK(mst_calc_method IN ('BEST', 'AVERAGE', 'LATEST', 'TOTAL')) DEFAULT 'BEST'
    - `assignment_completion_pct`: REAL DEFAULT 100.0
    - `created_by`: INTEGER REFERENCES users(id)
    - `updated_at`: DATETIME DEFAULT CURRENT_TIMESTAMP

13. **`attendance_sessions`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `subject_id`: INTEGER REFERENCES subjects(id) ON DELETE CASCADE
    - `section_id`: INTEGER REFERENCES sections(id) ON DELETE CASCADE
    - `date`: DATE NOT NULL
    - `lecture_type`: TEXT CHECK(lecture_type IN ('Theory', 'Lab', 'Tutorial', 'Other')) NOT NULL
    - `taken_by`: INTEGER REFERENCES users(id)
    - `total_students`: INTEGER DEFAULT 0
    - `present_count`: INTEGER DEFAULT 0
    - `absent_count`: INTEGER DEFAULT 0
    - `leave_count`: INTEGER DEFAULT 0
    - `created_at`: DATETIME DEFAULT CURRENT_TIMESTAMP
    - `updated_at`: DATETIME DEFAULT CURRENT_TIMESTAMP
    - UNIQUE(subject_id, section_id, date, lecture_type)

14. **`attendance_records`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `session_id`: INTEGER REFERENCES attendance_sessions(id) ON DELETE CASCADE
    - `student_id`: INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE
    - `status`: TEXT CHECK(status IN ('PRESENT', 'ABSENT', 'LEAVE')) NOT NULL
    - `created_at`: DATETIME DEFAULT CURRENT_TIMESTAMP
    - `updated_at`: DATETIME DEFAULT CURRENT_TIMESTAMP
    - UNIQUE(session_id, student_id)

15. **`attendance_edit_history`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `attendance_record_id`: INTEGER REFERENCES attendance_records(id) ON DELETE CASCADE
    - `student_id`: INTEGER REFERENCES student_profiles(id)
    - `session_id`: INTEGER REFERENCES attendance_sessions(id)
    - `old_status`: TEXT NOT NULL
    - `new_status`: TEXT NOT NULL
    - `changed_by`: INTEGER REFERENCES users(id)
    - `reason`: TEXT
    - `created_at`: DATETIME DEFAULT CURRENT_TIMESTAMP

16. **`mst_records`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `student_id`: INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE
    - `subject_id`: INTEGER REFERENCES subjects(id) ON DELETE CASCADE
    - `mst_name`: TEXT NOT NULL (e.g. 'MST 1', 'MST 2')
    - `marks_obtained`: REAL NOT NULL
    - `max_marks`: REAL NOT NULL DEFAULT 25.0
    - `date`: DATE NOT NULL
    - `entered_by`: INTEGER REFERENCES users(id)
    - `created_at`: DATETIME DEFAULT CURRENT_TIMESTAMP
    - `updated_at`: DATETIME DEFAULT CURRENT_TIMESTAMP
    - UNIQUE(student_id, subject_id, mst_name)

17. **`mst_edit_history`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `mst_record_id`: INTEGER REFERENCES mst_records(id) ON DELETE CASCADE
    - `student_id`: INTEGER REFERENCES student_profiles(id)
    - `subject_id`: INTEGER REFERENCES subjects(id)
    - `old_marks`: REAL NOT NULL
    - `new_marks`: REAL NOT NULL
    - `changed_by`: INTEGER REFERENCES users(id)
    - `reason`: TEXT
    - `created_at`: DATETIME DEFAULT CURRENT_TIMESTAMP

18. **`assignments`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `subject_id`: INTEGER REFERENCES subjects(id) ON DELETE CASCADE
    - `section_id`: INTEGER REFERENCES sections(id)
    - `title`: TEXT NOT NULL
    - `description`: TEXT
    - `max_marks`: REAL DEFAULT 10.0
    - `due_date`: DATE NOT NULL
    - `status`: TEXT CHECK(status IN ('ACTIVE', 'CLOSED')) DEFAULT 'ACTIVE'
    - `created_by`: INTEGER REFERENCES users(id)
    - `created_at`: DATETIME DEFAULT CURRENT_TIMESTAMP

19. **`assignment_submissions`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `assignment_id`: INTEGER REFERENCES assignments(id) ON DELETE CASCADE
    - `student_id`: INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE
    - `status`: TEXT CHECK(status IN ('SUBMITTED', 'NOT_SUBMITTED', 'EVALUATED')) DEFAULT 'NOT_SUBMITTED'
    - `marks`: REAL DEFAULT 0.0
    - `submitted_at`: DATETIME
    - `evaluated_by`: INTEGER REFERENCES users(id)
    - `remarks`: TEXT
    - `updated_at`: DATETIME DEFAULT CURRENT_TIMESTAMP
    - UNIQUE(assignment_id, student_id)

20. **`eligibility_results`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `student_id`: INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE
    - `subject_id`: INTEGER REFERENCES subjects(id) ON DELETE CASCADE
    - `attendance_pct`: REAL DEFAULT 0.0
    - `mst_final_marks`: REAL DEFAULT 0.0
    - `mst_max_marks`: REAL DEFAULT 25.0
    - `assignments_completed`: INTEGER DEFAULT 0
    - `assignments_required`: INTEGER DEFAULT 0
    - `status`: TEXT CHECK(status IN ('CLEARED', 'PENDING', 'EXTRA_ASSIGNMENT_REQUIRED')) NOT NULL
    - `extra_assignment_required`: INTEGER DEFAULT 0
    - `last_calculated_at`: DATETIME DEFAULT CURRENT_TIMESTAMP
    - UNIQUE(student_id, subject_id)

21. **`eligibility_failures`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `eligibility_result_id`: INTEGER REFERENCES eligibility_results(id) ON DELETE CASCADE
    - `student_id`: INTEGER REFERENCES student_profiles(id)
    - `subject_id`: INTEGER REFERENCES subjects(id)
    - `criteria_type`: TEXT NOT NULL (e.g. 'ATTENDANCE', 'MST', 'ASSIGNMENT')
    - `required_value`: TEXT NOT NULL
    - `actual_value`: TEXT NOT NULL
    - `reason`: TEXT NOT NULL
    - `created_at`: DATETIME DEFAULT CURRENT_TIMESTAMP

22. **`extra_assignments`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `student_id`: INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE
    - `subject_id`: INTEGER REFERENCES subjects(id) ON DELETE CASCADE
    - `failed_criteria`: TEXT NOT NULL
    - `reason`: TEXT NOT NULL
    - `title`: TEXT
    - `description`: TEXT
    - `due_date`: DATE
    - `status`: TEXT CHECK(status IN ('REQUIRED', 'ASSIGNED', 'SUBMITTED', 'COMPLETED', 'CANCELLED')) DEFAULT 'REQUIRED'
    - `assigned_by`: INTEGER REFERENCES users(id)
    - `created_at`: DATETIME DEFAULT CURRENT_TIMESTAMP
    - `updated_at`: DATETIME DEFAULT CURRENT_TIMESTAMP

23. **`no_dues_certificates`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `certificate_number`: TEXT UNIQUE NOT NULL
    - `student_id`: INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE
    - `academic_session_id`: INTEGER REFERENCES academic_sessions(id)
    - `semester_id`: INTEGER REFERENCES semesters(id)
    - `status`: TEXT CHECK(status IN ('ISSUED', 'REVOKED')) DEFAULT 'ISSUED'
    - `verification_code`: TEXT UNIQUE NOT NULL
    - `generated_at`: DATETIME DEFAULT CURRENT_TIMESTAMP

24. **`notifications`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `user_id`: INTEGER REFERENCES users(id) ON DELETE CASCADE
    - `title`: TEXT NOT NULL
    - `message`: TEXT NOT NULL
    - `module`: TEXT NOT NULL
    - `is_read`: INTEGER DEFAULT 0
    - `created_at`: DATETIME DEFAULT CURRENT_TIMESTAMP

25. **`audit_logs`**
    - `id`: INTEGER PRIMARY KEY AUTOINCREMENT
    - `action`: TEXT NOT NULL
    - `user_id`: INTEGER REFERENCES users(id)
    - `user_name`: TEXT NOT NULL
    - `role`: TEXT NOT NULL
    - `entity`: TEXT NOT NULL
    - `entity_id`: TEXT NOT NULL
    - `old_value`: TEXT
    - `new_value`: TEXT
    - `reason`: TEXT
    - `ip_address`: TEXT
    - `created_at`: DATETIME DEFAULT CURRENT_TIMESTAMP

---

## 3. Role Permission Matrix

| Capability / Resource | HOD | Professor | Student | Server Verification Logic |
| :--- | :---: | :---: | :---: | :--- |
| **System Dashboard** | Full Institution | Assigned Subjects & Sections Only | Own Profile Only | `role === 'HOD'` or filtered by user assignment |
| **Teacher Management** | Create, Edit, Activate, Reset Pwd | None (403) | None (403) | `requireRole('HOD')` |
| **Subject & Section Setup**| Full Management | Read Only | None (403) | `requireRole('HOD')` |
| **Set Subject Criteria** | Override All | Assigned Subjects Only | None (403) | Subject assignment check in middleware |
| **Mark Attendance** | Full Management | Assigned Subject + Section Only | Read Only (Own History) | Check `subject_assignments` for (user, subject, section) |
| **Edit Submitted Attendance**| Full Management | Assigned Subject + Section Only | Forbidden (403) | Validates assignment + creates `attendance_edit_history` |
| **Enter / Edit MST Marks** | Full Management | Assigned Subject + Section Only | Read Only (Own Marks) | Assignment check + creates `mst_edit_history` |
| **Create Assignments** | Full Management | Assigned Subject + Section Only | Read Only | Assignment check |
| **Mark Assignment Status** | Full Management | Assigned Subject + Section Only | View Only | Assignment check |
| **Extra Assignment Update** | Full Management | Assigned Subject Only | View Only | Assignment check |
| **Excel Upload: Students** | Permitted | Forbidden (403) | Forbidden (403) | `requireRole('HOD')` |
| **Excel Upload: Attendance**| Permitted | Assigned Subject + Section Only | Forbidden (403) | Verifies each row against professor permissions |
| **View Audit Logs** | Full Institution | Forbidden (403) | Forbidden (403) | `requireRole('HOD')` |
| **Generate No Dues Cert** | Permitted for Cleared | Permitted for Cleared | Download Own if 100% Cleared | Recalculates all subjects before issuing |

---

## 4. Centralized Eligibility Engine Architecture

The Eligibility Engine operates as a single deterministic service. It accepts either `(studentId, subjectId)` or triggers batch evaluation across all enrolled students of a subject/section.

### Calculation Pipeline:
```
Trigger Event:
[Attendance Submitted/Edited] OR [MST Changed] OR [Assignment Updated] OR [Criteria Modified]
                             │
                             ▼
               FETCH SUBJECT CRITERIA (subject_id)
      - min_attendance_pct (e.g. 75.0%)
      - min_mst_marks (e.g. 15.0 / 25.0)
      - mst_calc_method (BEST / AVERAGE / LATEST / TOTAL)
      - required_assignments (e.g. 8)
                             │
                             ▼
              FETCH STUDENT SUBJECT AGGREGATES
      1. Attendance % = (Present Sessions / Total Sessions) * 100
      2. MST Marks = calculated according to mst_calc_method
      3. Completed Assignments = Count of 'SUBMITTED' or 'EVALUATED'
                             │
                             ▼
                EVALUATE AGAINST THRESHOLDS
      - Attendance >= min_attendance_pct ? PASS : FAIL [Reason: "Attendance X% < Req Y%"]
      - MST >= min_mst_marks ? PASS : FAIL [Reason: "MST Marks X < Req Y"]
      - Assignments >= required_assignments ? PASS : FAIL [Reason: "Submitted X/Y"]
                             │
                             ▼
                      DETERMINE STATUS
   ┌─────────────────────────┴────────────────────────┐
   │ All Criteria Met                                 │ Any Criteria Failed
   ▼                                                  ▼
STATUS = 'CLEARED'                           STATUS = 'EXTRA_ASSIGNMENT_REQUIRED'
Delete active extra assignment req           Create/Update `extra_assignments` with failed criteria
                             │
                             ▼
              UPDATE `eligibility_results` & `eligibility_failures`
                             │
                             ▼
            RECALCULATE STUDENT OVERALL NO DUES STATUS
   - Enrolled Subjects Count: N
   - Cleared Subjects Count: C
   - Extra Assignment Required Count: E
   - Pending Count: P
   IF (C === N): OVERALL = 'NO DUES CLEARED' -> Certificate Generation Allowed!
   ELSE IF (E > 0): OVERALL = 'EXTRA ASSIGNMENT REQUIRED'
   ELSE: OVERALL = 'PENDING'
                             │
                             ▼
      RECORD AUDIT LOG (if status changed) + NOTIFY STUDENT
```

---

## 5. Excel Import & Export Architecture

### 3-Step Wizard Workflow:
1. **Upload & Parse**:
   - Accepts `.xlsx` or `.csv` using SheetJS (`xlsx`).
   - Parses sheets into strict typed row structures.
2. **Validate & Preview**:
   - Checks row headers against expected template schema.
   - Validates existence of Foreign Keys (`roll_number`, `subject_code`, `section_name`).
   - Validates ranges (e.g. Attendance status must be `PRESENT`, `ABSENT`, or `LEAVE`; MST marks must be `0 <= marks <= max_marks`).
   - Checks permission boundaries (e.g. Professor can only upload for their assigned subject and section).
   - Flags duplicate entries and missing fields with explicit row-level error remarks.
   - Returns statistics: `totalRows`, `validRows`, `errorRows`, `duplicateRows`.
3. **Commit Transaction**:
   - Only executed upon explicit user confirmation.
   - Wraps database insertions/updates in an atomic SQLite transaction:
     ```typescript
     const commitTransaction = db.transaction((rows) => {
       for (const row of rows) {
         // insert / update record
         // trigger audit log
       }
       // trigger eligibility recalculation for all affected students
     });
     ```
   - Automatically recalibrates eligibility results and updates overall No Dues status.

---

## 6. Authentication & Security Model
- **Password Protection**: Passwords hashed with `bcryptjs` (salt rounds: 10).
- **Session Tokens**: Cryptographically signed JSON Web Tokens (JWT) containing `userId`, `role`, `departmentId`, `employeeId`/`rollNumber`.
- **RBAC Guards**:
  - `requireAuth`: Verifies token signature and checks user active status.
  - `requireRole(allowedRoles[])`: Rejects unauthorized actions with 403 Forbidden.
  - `verifyProfessorSubjectAccess`: Database-level query verifying the professor's assignment record for that specific subject and section before any write operation.
- **SQL Injection Prevention**: 100% parameterized SQL prepared statements using `better-sqlite3`.
- **Audit Logging**: Immutable event ledger recording actor, IP address, timestamp, entity name, entity ID, previous value, new value, and justification reason.

---

## 7. Folder Structure
```
minor project 1/
├── server/
│   ├── db/
│   │   ├── connection.ts          # SQLite connection with foreign keys enabled
│   │   ├── schema.ts              # DDL schema definition with triggers & indices
│   │   └── seed.ts                # Realistic college dataset (HOD, 5+ Profs, 100+ Students)
│   ├── middleware/
│   │   ├── auth.ts                # JWT authentication & role-based route guards
│   │   └── audit.ts               # Automated audit logging interceptor
│   ├── services/
│   │   ├── eligibilityEngine.ts   # Centralized reusable academic clearance calculator
│   │   ├── excelService.ts        # XLSX parsing, template generation & validation
│   │   └── certificateService.ts  # Verification & unique certificate generation
│   ├── routes/
│   │   ├── auth.routes.ts         # Login, verify, logout, password reset
│   │   ├── hod.routes.ts          # Teachers, subjects, sections, institutional stats
│   │   ├── professor.routes.ts    # Attendance taking/editing, MST, assignments, criteria
│   │   ├── student.routes.ts      # Profile, subject clearance, attendance/MST history
│   │   ├── eligibility.routes.ts  # Trigger recalculations, inspect failed criteria
│   │   ├── excel.routes.ts        # Templates, preview/validate, commit upload
│   │   ├── reports.routes.ts      # Exportable institutional & section reports
│   │   ├── notifications.routes.ts# Read/unread notifications
│   │   └── audit.routes.ts        # Immutable audit log access for HOD
│   ├── tests/
│   │   └── index.test.ts          # 10 rigorous test cases (Cases 1 to 10)
│   └── index.ts                   # Express application entrypoint
├── src/
│   ├── api/
│   │   └── client.ts              # Axios/Fetch client with automatic token injection
│   ├── components/
│   │   ├── common/                # Sidebar, Navbar, Badges, Modals, Cards
│   │   ├── charts/                # Donut, Attendance Trend, Progress bars
│   │   ├── excel/                 # 3-Step Excel Upload Modal & Error Viewer
│   │   └── certificate/           # Printable Official No Dues Certificate Modal
│   ├── pages/
│   │   ├── login/                 # Modern role selector login page
│   │   ├── hod/                   # HOD Dashboard, Teachers, Students, Criteria, Audit
│   │   ├── professor/             # Attendance (Daily & History), MST, Assignments, Criteria
│   │   └── student/               # Student Dashboard, Subjects, Pending Requirements
│   ├── context/
│   │   └── AuthContext.tsx        # Global auth state & role handling
│   ├── types/
│   │   └── index.ts               # Shared TypeScript data models
│   ├── index.css                  # Tailwind styles and custom ERP animations
│   ├── App.tsx                    # Route definitions and role-protected layouts
│   └── main.tsx                   # React root entry
├── ARCHITECTURE.md                # System documentation (this document)
├── tsconfig.json
├── vite.config.ts
└── package.json
```
