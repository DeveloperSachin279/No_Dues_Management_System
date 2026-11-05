import React, { useState } from 'react';
import { useAuth, AuthProvider } from './context/AuthContext';
import { LoginPage } from './pages/login/LoginPage';
import { Sidebar } from './components/common/Sidebar';
import { Navbar } from './components/common/Navbar';

// HOD Pages
import { HODDashboard } from './pages/hod/HODDashboard';
import { HODTeachers } from './pages/hod/HODTeachers';
import { HODStudents } from './pages/hod/HODStudents';
import { HODSubjects } from './pages/hod/HODSubjects';
import { HODAuditLogs } from './pages/hod/HODAuditLogs';
import { HODReports } from './pages/hod/HODReports';
import { HODForwardNoDues } from './pages/hod/HODForwardNoDues';

// Professor Pages
import { ProfessorDashboard } from './pages/professor/ProfessorDashboard';
import { ProfessorAttendance } from './pages/professor/ProfessorAttendance';
import { ProfessorMST } from './pages/professor/ProfessorMST';
import { ProfessorAssignments } from './pages/professor/ProfessorAssignments';
import { ProfessorCriteria } from './pages/professor/ProfessorCriteria';
import { ProfessorExtraAssignments } from './pages/professor/ProfessorExtraAssignments';
import { ProfessorForwardNoDues } from './pages/professor/ProfessorForwardNoDues';

// Student Pages
import { StudentDashboard } from './pages/student/StudentDashboard';
import { StudentAttendance } from './pages/student/StudentAttendance';
import { StudentMST } from './pages/student/StudentMST';
import { StudentAssignments } from './pages/student/StudentAssignments';
import { StudentNoDues } from './pages/student/StudentNoDues';

const AppContent: React.FC = () => {
  const { user, loading } = useAuth();
  const [currentTab, setCurrentTab] = useState<string>('dashboard');
  const [searchQuery, setSearchQuery] = useState<string>('');

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center text-white text-xs">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
          <span className="font-semibold text-slate-400">Loading No Dues Academic ERP...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  // Render view based on role and active tab
  const renderRoleView = () => {
    if (user.role === 'HOD') {
      switch (currentTab) {
        case 'dashboard':
          return <HODDashboard onNavigateTab={setCurrentTab} />;
        case 'teachers':
          return <HODTeachers />;
        case 'students':
        case 'excel':
          return <HODStudents />;
        case 'subjects':
        case 'sections':
          return <HODSubjects />;
        case 'criteria':
          return <ProfessorCriteria />;
        case 'no-dues':
          return <HODStudents />;
        case 'forward-nodues':
          return <HODForwardNoDues />;
        case 'reports':
          return <HODReports />;
        case 'audit':
          return <HODAuditLogs />;
        default:
          return <HODDashboard onNavigateTab={setCurrentTab} />;
      }
    } else if (user.role === 'PROFESSOR') {
      switch (currentTab) {
        case 'dashboard':
          return <ProfessorDashboard onNavigateTab={setCurrentTab} />;
        case 'attendance':
          return <ProfessorAttendance />;
        case 'students':
          return <ProfessorAttendance />;
        case 'forward-nodues':
          return <ProfessorForwardNoDues />;
        case 'excel':
          return <ProfessorAttendance />;
        case 'mst':
          return <ProfessorMST />;
        case 'assignments':
          return <ProfessorAssignments />;
        case 'criteria':
          return <ProfessorCriteria />;
        case 'extra':
          return <ProfessorExtraAssignments />;
        case 'reports':
        case 'subjects':
          return <ProfessorDashboard onNavigateTab={setCurrentTab} />;
        default:
          return <ProfessorDashboard onNavigateTab={setCurrentTab} />;
      }
    } else {
      // STUDENT
      switch (currentTab) {
        case 'dashboard':
        case 'subjects':
          return <StudentDashboard />;
        case 'attendance':
          return <StudentAttendance />;
        case 'mst':
          return <StudentMST />;
        case 'assignments':
          return <StudentAssignments />;
        case 'no-dues':
          return <StudentNoDues />;
        default:
          return <StudentDashboard />;
      }
    }
  };

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden font-sans">
      {/* Dark Navy Sidebar */}
      <Sidebar currentTab={currentTab} onSelectTab={setCurrentTab} />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Header Navbar */}
        <Navbar searchQuery={searchQuery} onSearchChange={setSearchQuery} />

        {/* Scrollable Viewport */}
        <main className="flex-1 overflow-y-auto p-6 sm:p-8">
          <div className="max-w-7xl mx-auto">
            {renderRoleView()}
          </div>
        </main>
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
};

export default App;
