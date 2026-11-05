import React from 'react';
import {
  GraduationCap,
  LayoutDashboard,
  Users,
  UserCheck,
  BookOpen,
  CalendarCheck,
  FileCheck2,
  SlidersHorizontal,
  FileSpreadsheet,
  BarChart3,
  History,
  Layers,
  Award,
  LogOut,
  FolderPlus,
  ClipboardList,
  Send,
  BellRing
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

interface SidebarProps {
  currentTab: string;
  onSelectTab: (tab: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ currentTab, onSelectTab }) => {
  const { user, logout } = useAuth();
  const role = user?.role || 'HOD';

  const hodNavItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'teachers', label: 'Manage Teachers', icon: UserCheck },
    { id: 'students', label: 'Student Database', icon: Users },
    { id: 'subjects', label: 'Manage Subjects', icon: BookOpen },
    { id: 'sections', label: 'Manage Sections', icon: Layers },
    { id: 'forward-nodues', label: 'Forward NoDues', icon: Send },
    { id: 'criteria', label: 'Criteria Settings', icon: SlidersHorizontal },
    { id: 'no-dues', label: 'No Dues Status', icon: FileCheck2 },
    { id: 'reports', label: 'Reports & Export', icon: BarChart3 },
    { id: 'excel', label: 'Excel Management', icon: FileSpreadsheet },
    { id: 'audit', label: 'Activity Logs', icon: History },
  ];

  const profNavItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'subjects', label: 'My Subjects', icon: BookOpen },
    { id: 'students', label: 'Students', icon: Users },
    { id: 'forward-nodues', label: 'Forward NoDues', icon: Send },
    { id: 'mst', label: 'MST Marks', icon: FileCheck2 },
    { id: 'assignments', label: 'Assignments', icon: ClipboardList },
    { id: 'criteria', label: 'Set Criteria', icon: SlidersHorizontal },
    { id: 'extra', label: 'Extra Tasks', icon: FolderPlus },
    { id: 'excel', label: 'Upload via Excel', icon: FileSpreadsheet },
    { id: 'reports', label: 'Reports', icon: BarChart3 },
  ];

  const studentNavItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'subjects', label: 'My Subjects', icon: BookOpen },
    { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
    { id: 'mst', label: 'MST Marks', icon: FileCheck2 },
    { id: 'assignments', label: 'Assignments', icon: ClipboardList },
    { id: 'no-dues', label: 'No Dues Status', icon: Award },
  ];

  const navItems = role === 'HOD' ? hodNavItems : role === 'PROFESSOR' ? profNavItems : studentNavItems;

  const panelTitle = role === 'HOD' ? 'HOD Panel' : role === 'PROFESSOR' ? 'Professor Panel' : 'Student Panel';

  return (
    <aside className="w-64 bg-slate-900 text-slate-300 flex flex-col h-screen select-none shrink-0 border-r border-slate-800">
      
      {/* Brand Header */}
      <div className="p-5 flex items-center gap-3 border-b border-slate-800/80">
        <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20">
          <GraduationCap className="w-6 h-6" />
        </div>
        <div>
          <h1 className="text-base font-bold text-white tracking-tight leading-tight">No Dues</h1>
          <p className="text-[11px] font-medium text-slate-400">{panelTitle}</p>
        </div>
      </div>

      {/* Navigation Menu */}
      <div className="flex-1 py-4 px-3 overflow-y-auto space-y-1">
        <div className="px-3 pb-2 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
          Navigation
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                isActive
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* User Footer Profile */}
      <div className="p-3 border-t border-slate-800/80 bg-slate-950/40">
        <div className="flex items-center justify-between p-2 rounded-xl bg-slate-800/40 border border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center text-xs font-bold shrink-0">
              {user?.fullName?.charAt(0) || 'U'}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate leading-tight">
                {user?.fullName || user?.username || 'User'}
              </p>
              <p className="text-[10px] text-slate-400 truncate font-mono">
                {user?.employeeId || user?.rollNumber || user?.role}
              </p>
            </div>
          </div>
          <button
            onClick={logout}
            title="Log Out"
            className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

    </aside>
  );
};

export default Sidebar;
