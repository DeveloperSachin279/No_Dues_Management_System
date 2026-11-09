import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage } from './pages/login/LoginPage';
import { AppShell } from './components/layout/AppShell';
import { ExcelSyncPage } from './pages/faculty/ExcelSyncPage';
import { FacultyOverview } from './pages/faculty/FacultyOverview';
import { FacultySubjectPage } from './pages/faculty/FacultySubjectPage';
import { TgOverview } from './pages/tg/TgOverview';
import { TgStudentsPage } from './pages/tg/TgStudentsPage';
import { HodOverview } from './pages/hod/HodOverview';
import { HodStudentsPage } from './pages/hod/HodStudentsPage';
import { HodReportsPage } from './pages/hod/HodReportsPage';
import { HodAuditPage } from './pages/hod/HodAuditPage';
import { StudentDashboard } from './pages/student/StudentDashboard';
import { NotificationsPage } from './pages/notifications/NotificationsPage';

const RequireAuth: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center text-white text-xs">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          <span className="font-semibold text-slate-400">Loading No Dues System…</span>
        </div>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <LoginPage />;
  return <>{children}</>;
};

const AppRoutes: React.FC = () => {
  const { user } = useAuth();

  return (
    <Routes>
      <Route
        path="/login"
        element={user ? <Navigate to="/" replace /> : <LoginPage />}
      />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to={`/${(user?.roles[0] ?? 'HOD').toLowerCase()}`} replace />} />
        <Route path="/hod" element={<HodOverview />} />
        <Route path="/hod/students" element={<HodStudentsPage />} />
        <Route path="/hod/reports" element={<HodReportsPage />} />
        <Route path="/hod/audit" element={<HodAuditPage />} />
        <Route path="/hod/excel" element={<ExcelSyncPage />} />
        <Route path="/faculty" element={<FacultyOverview />} />
        <Route path="/faculty/excel" element={<ExcelSyncPage />} />
        <Route path="/faculty/subjects/:subjectId/:sectionId" element={<FacultySubjectPage />} />
        <Route path="/tg" element={<TgOverview />} />
        <Route path="/tg/students" element={<TgStudentsPage />} />
        <Route path="/tg/excel" element={<ExcelSyncPage mode="tg" />} />
        <Route path="/student" element={<StudentDashboard />} />
        <Route path="/notifications" element={<NotificationsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
};

export const App: React.FC = () => (
  <AuthProvider>
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  </AuthProvider>
);

export default App;
