const API_BASE = '/api';

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem('erp_token');
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  if (response.status === 401) {
    // If unauthorized, clear token and notify
    localStorage.removeItem('erp_token');
    localStorage.removeItem('erp_user');
    if (!window.location.pathname.includes('/login')) {
      window.location.href = '/login';
    }
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new ApiError(response.status, data.error || data.message || `Request failed with status ${response.status}`);
  }

  return data as T;
}

export const api = {
  // Auth
  auth: {
    login: (credentials: { identifier: string; password: string; role?: string }) =>
      request<{ token: string; user: any }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(credentials),
      }),
    me: () => request<{ user: any }>('/auth/me'),
    logout: () => {
      localStorage.removeItem('erp_token');
      localStorage.removeItem('erp_user');
      return Promise.resolve();
    },
  },

  // HOD APIs
  hod: {
    getStats: () => request<any>('/hod/stats'),
    getTeachers: () => request<any[]>('/hod/teachers'),
    createTeacher: (data: any) =>
      request<any>('/hod/teachers', { method: 'POST', body: JSON.stringify(data) }),
    updateTeacher: (id: number, data: any) =>
      request<any>(`/hod/teachers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    getSubjects: () => request<any[]>('/hod/subjects'),
    createSubject: (data: any) =>
      request<any>('/hod/subjects', { method: 'POST', body: JSON.stringify(data) }),
    assignSubject: (data: any) =>
      request<any>('/hod/subjects/assign', { method: 'POST', body: JSON.stringify(data) }),
    getSections: () => request<any[]>('/hod/sections'),
    getStudents: (params?: { sectionId?: string; search?: string; status?: string }) => {
      const q = new URLSearchParams(params as any).toString();
      return request<any[]>(`/hod/students?${q}`);
    },
    createStudent: (data: any) =>
      request<any>('/hod/students', { method: 'POST', body: JSON.stringify(data) }),
    getNoDuesOverview: (params?: { sectionId?: string; status?: string }) => {
      const q = new URLSearchParams(params as any).toString();
      return request<any[]>(`/hod/no-dues-roster?${q}`);
    },
    getAuditLogs: (limit = 100) => request<any[]>(`/audit?limit=${limit}`),
    getReports: (type: string) => request<any>(`/reports/${type}`),
    // Forward NoDues
    getForwardNoDuesSubjects: (params?: { sectionId?: string; semesterId?: string }) => {
      const q = new URLSearchParams(params as any).toString();
      return request<any>(`/hod/forward-nodues/subjects?${q}`);
    },
    getForwardNoDuesSubjectDetail: (subjectId: number, sectionId: number) =>
      request<any>(`/hod/forward-nodues/subject-detail?subjectId=${subjectId}&sectionId=${sectionId}`),
    getForwardNoDuesStudentMatrix: (params?: { sectionId?: string; semesterId?: string; search?: string }) => {
      const q = new URLSearchParams(params as any).toString();
      return request<any>(`/hod/forward-nodues/student-matrix?${q}`);
    },
    finalizeNoDues: (payload: { studentIds: number[]; remarks?: string }) =>
      request<any>('/hod/forward-nodues/finalize', { method: 'POST', body: JSON.stringify(payload) }),
    sendForwardingReminder: (payload: { professorUserId: number; subjectName: string; subjectCode?: string; sectionName?: string; message?: string }) =>
      request<any>('/hod/forward-nodues/send-reminder', { method: 'POST', body: JSON.stringify(payload) }),
  },

  // Professor APIs
  professor: {
    getStats: () => request<any>('/professor/stats'),
    getMySubjects: () => request<any[]>('/professor/my-subjects'),
    getAttendanceStudents: (subjectId: number, sectionId: number, date?: string) =>
      request<any>(`/professor/attendance/students?subjectId=${subjectId}&sectionId=${sectionId}&date=${date || ''}`),
    submitAttendance: (payload: {
      subjectId: number;
      sectionId: number;
      date: string;
      lectureType: string;
      records: Array<{ studentId: number; status: string }>;
    }) =>
      request<any>('/professor/attendance/submit', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    getAttendanceHistory: (subjectId?: number, sectionId?: number) => {
      const q = new URLSearchParams({
        ...(subjectId ? { subjectId: String(subjectId) } : {}),
        ...(sectionId ? { sectionId: String(sectionId) } : {}),
      }).toString();
      return request<any[]>(`/professor/attendance/history?${q}`);
    },
    editAttendanceRecord: (payload: {
      attendanceRecordId: number;
      newStatus: string;
      reason?: string;
    }) =>
      request<any>('/professor/attendance/edit-record', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    getMstMarks: (subjectId: number, sectionId: number) =>
      request<any>(`/professor/mst?subjectId=${subjectId}&sectionId=${sectionId}`),
    saveMstRecord: (payload: {
      studentId: number;
      subjectId: number;
      mstName: string;
      marksObtained: number;
      maxMarks?: number;
      date: string;
      reason?: string;
    }) =>
      request<any>('/professor/mst', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    getAssignments: (subjectId: number, sectionId?: number) =>
      request<any[]>(`/professor/assignments?subjectId=${subjectId}&sectionId=${sectionId || ''}`),
    createAssignment: (payload: any) =>
      request<any>('/professor/assignments', { method: 'POST', body: JSON.stringify(payload) }),
    getAssignmentSubmissions: (assignmentId: number) =>
      request<any[]>(`/professor/assignments/${assignmentId}/submissions`),
    updateSubmissionStatus: (payload: {
      assignmentId: number;
      studentId: number;
      status: string;
      marks?: number;
      remarks?: string;
    }) =>
      request<any>('/professor/assignments/submissions', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    getCriteria: (subjectId: number) =>
      request<any>(`/professor/criteria?subjectId=${subjectId}`),
    saveCriteria: (payload: any) =>
      request<any>('/professor/criteria', { method: 'POST', body: JSON.stringify(payload) }),
    getExtraAssignments: (subjectId?: number) =>
      request<any[]>(`/professor/extra-assignments?subjectId=${subjectId || ''}`),
    updateExtraAssignment: (id: number, payload: any) =>
      request<any>(`/professor/extra-assignments/${id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    // Forward NoDues
    getForwardNoDuesStudents: (subjectId: number, sectionId: number) =>
      request<any>(`/professor/forward-nodues/students?subjectId=${subjectId}&sectionId=${sectionId}`),
    submitForwardNoDues: (payload: { subjectId: number; sectionId: number; studentIds: number[]; remarks?: string }) =>
      request<any>('/professor/forward-nodues/submit', { method: 'POST', body: JSON.stringify(payload) }),
    syncPendingForwardNoDues: (subjectId: number, sectionId: number) =>
      request<any>('/professor/forward-nodues/sync-pending', { method: 'POST', body: JSON.stringify({ subjectId, sectionId }) }),
    getForwardNoDuesHistory: () =>
      request<any[]>('/professor/forward-nodues/history'),
  },

  // Student APIs
  student: {
    getDashboard: () => request<any>('/student/dashboard'),
    getSubjectDetails: (subjectId: number) =>
      request<any>(`/student/subjects/${subjectId}`),
    getMyAttendance: () => request<any>('/student/attendance'),
    getMyMst: () => request<any>('/student/mst'),
    getMyAssignments: () => request<any>('/student/assignments'),
    getCertificate: () => request<any>('/student/certificate'),
  },

  // Excel APIs
  excel: {
    downloadTemplate: (type: 'attendance' | 'students' | 'mst') => {
      window.open(`${API_BASE}/excel/template?type=${type}`, '_blank');
    },
    validateAttendance: (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      const token = localStorage.getItem('erp_token');
      return fetch(`${API_BASE}/excel/validate-attendance`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      }).then(res => res.json());
    },
    commitAttendance: (validRows: any[]) =>
      request<any>('/excel/commit-attendance', {
        method: 'POST',
        body: JSON.stringify({ rows: validRows }),
      }),
    validateStudents: (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      const token = localStorage.getItem('erp_token');
      return fetch(`${API_BASE}/excel/validate-students`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      }).then(res => res.json());
    },
    commitStudents: (validRows: any[]) =>
      request<any>('/excel/commit-students', {
        method: 'POST',
        body: JSON.stringify({ rows: validRows }),
      }),
  },

  // Notifications
  notifications: {
    getAll: () => request<any[]>('/notifications'),
    markRead: (id: number) =>
      request<any>(`/notifications/${id}/read`, { method: 'PUT' }),
    markAllRead: () => request<any>('/notifications/read-all', { method: 'PUT' }),
  },
};

export default api;
