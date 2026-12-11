import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage } from './pages/login/LoginPage';
import { AppShell } from './components/layout/AppShell';

/* Route-level code splitting keeps the initial login bundle small. Every
 * workspace page is loaded on demand; the authenticated shell and login stay
 * eager because they render first. */
const ExcelSyncPage = lazy(() =>
  import('./pages/faculty/ExcelSyncPage').then((m) => ({ default: m.ExcelSyncPage })));
const FacultyOverview = lazy(() =>
  import('./pages/faculty/FacultyOverview').then((m) => ({ default: m.FacultyOverview })));
const FacultySubjectPage = lazy(() =>
  import('./pages/faculty/FacultySubjectPage').then((m) => ({ default: m.FacultySubjectPage })));
const TgOverview = lazy(() =>
  import('./pages/tg/TgOverview').then((m) => ({ default: m.TgOverview })));
const Sem7TgOverview = lazy(() =>
  import('./pages/tg/Sem7TgOverview').then((m) => ({ default: m.Sem7TgOverview })));
const TgStudentsPage = lazy(() =>
  import('./pages/tg/TgStudentsPage').then((m) => ({ default: m.TgStudentsPage })));
const HodOverview = lazy(() =>
  import('./pages/hod/HodOverview').then((m) => ({ default: m.HodOverview })));
const HodStudentsPage = lazy(() =>
  import('./pages/hod/HodStudentsPage').then((m) => ({ default: m.HodStudentsPage })));
const HodReportsPage = lazy(() =>
  import('./pages/hod/HodReportsPage').then((m) => ({ default: m.HodReportsPage })));
const HodAuditPage = lazy(() =>
  import('./pages/hod/HodAuditPage').then((m) => ({ default: m.HodAuditPage })));
const AdminPage = lazy(() =>
  import('./pages/admin/AdminPage').then((m) => ({ default: m.AdminPage })));
const StudentDashboard = lazy(() =>
  import('./pages/student/StudentDashboard').then((m) => ({ default: m.StudentDashboard })));
const NotificationsPage = lazy(() =>
  import('./pages/notifications/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const NoticeBoardPage = lazy(() =>
  import('./pages/notices/NoticeBoardPage').then((m) => ({ default: m.NoticeBoardPage })));
const StudentSupportPage = lazy(() =>
  import('./pages/support/StudentSupportPage').then((m) => ({ default: m.StudentSupportPage })));
const StaffSupportPage = lazy(() =>
  import('./pages/support/StaffSupportPage').then((m) => ({ default: m.StaffSupportPage })));

const PageFallback: React.FC = () => (
  <div className="min-h-[320px] flex items-center justify-center text-slate-500">
    <div className="flex flex-col items-center gap-2.5">
      <div className="w-7 h-7 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
      <span className="text-xs font-medium">Loading workspace…</span>
    </div>
  </div>
);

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

function getHomePath(user: { id?: string; roles?: string[] } | null): string {
  if (!user) return '/login';
  if (user.id === 'dbae1865-367c-49ab-a684-10c31d40965a') return '/tg/sem7';
  const primary = user.roles?.[0] ?? 'HOD';
  return `/${primary.toLowerCase()}`;
}

const RequireRole: React.FC<{ allow: string[]; children: React.ReactNode }> = ({ allow, children }) => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  const allowed = user.roles.some((r) => allow.includes(r));
  if (!allowed) return <Navigate to={getHomePath(user)} replace />;
  return <>{children}</>;
};

const AppRoutes: React.FC = () => {
  const { user } = useAuth();

  return (
    <Suspense fallback={<PageFallback />}>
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
          <Route
            index
            element={<Navigate to={getHomePath(user)} replace />}
          />
          <Route path="/hod" element={<RequireRole allow={['HOD']}><HodOverview /></RequireRole>} />
          <Route path="/hod/students" element={<RequireRole allow={['HOD']}><HodStudentsPage /></RequireRole>} />
          <Route path="/hod/reports" element={<RequireRole allow={['HOD']}><HodReportsPage /></RequireRole>} />
          <Route path="/hod/audit" element={<RequireRole allow={['HOD']}><HodAuditPage /></RequireRole>} />
          <Route path="/hod/excel" element={<RequireRole allow={['HOD']}><ExcelSyncPage /></RequireRole>} />
          <Route path="/hod/admin" element={<RequireRole allow={['HOD']}><AdminPage /></RequireRole>} />
          <Route path="/faculty" element={<RequireRole allow={['FACULTY', 'HOD']}><FacultyOverview /></RequireRole>} />
          <Route path="/faculty/excel" element={<RequireRole allow={['FACULTY', 'HOD']}><ExcelSyncPage /></RequireRole>} />
          <Route path="/faculty/subjects/:subjectId/:sectionId" element={<RequireRole allow={['FACULTY', 'HOD']}><FacultySubjectPage /></RequireRole>} />
          <Route path="/faculty/support" element={<RequireRole allow={['FACULTY']}><StaffSupportPage mode="faculty" /></RequireRole>} />
          <Route path="/tg" element={<RequireRole allow={['TG', 'HOD']}><TgOverview /></RequireRole>} />
          <Route
            path="/tg/sem7"
            element={
              <RequireRole allow={['TG', 'HOD']}>
                {user?.id === 'dbae1865-367c-49ab-a684-10c31d40965a' ? <Sem7TgOverview /> : <Navigate to={getHomePath(user)} replace />}
              </RequireRole>
            }
          />
          <Route path="/tg/students" element={<RequireRole allow={['TG', 'HOD']}><TgStudentsPage /></RequireRole>} />
          <Route path="/tg/excel" element={<RequireRole allow={['TG', 'HOD']}><ExcelSyncPage mode="tg" /></RequireRole>} />
          <Route path="/tg/support" element={<RequireRole allow={['TG']}><StaffSupportPage mode="tg" /></RequireRole>} />
          <Route path="/student" element={<RequireRole allow={['STUDENT']}><StudentDashboard /></RequireRole>} />
          <Route path="/student/support" element={<RequireRole allow={['STUDENT']}><StudentSupportPage /></RequireRole>} />
          <Route path="/notices" element={<NoticeBoardPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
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
