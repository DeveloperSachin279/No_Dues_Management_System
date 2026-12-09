import React, { useState } from 'react';
import { NavLink, useNavigate, useLocation, Outlet } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  LayoutDashboard,
  LogOut,
  Menu,
  X,
  ShieldCheck,
  GraduationCap,
  Users,
  BookOpen,
  FileSpreadsheet,
  BarChart3,
  FileClock,
  Bell,
  Settings,
  KeyRound,
  Megaphone,
  LifeBuoy,
} from 'lucide-react';
import { NotificationBell } from './NotificationBell';
import { AccountSecurityModal } from '../common/AccountSecurityModal';

/** Phase nav: only modules that exist. Later phases append real entries here. */
const NAV: Record<string, Array<{ to: string; label: string; icon: React.ElementType }>> = {
  HOD: [
    { to: '/hod', label: 'Department Overview', icon: LayoutDashboard },
    { to: '/hod/students', label: 'Students', icon: Users },
    { to: '/hod/reports', label: 'Reports & Exports', icon: BarChart3 },
    { to: '/hod/audit', label: 'Audit Trail', icon: FileClock },
    { to: '/hod/excel', label: 'Excel Sync', icon: FileSpreadsheet },
    { to: '/hod/admin', label: 'Administration', icon: Settings },
    { to: '/notices', label: 'Notice Board', icon: Megaphone },
    { to: '/notifications', label: 'Notifications', icon: Bell },
  ],
  FACULTY: [
    { to: '/faculty', label: 'Overview', icon: LayoutDashboard },
    { to: '/faculty/excel', label: 'Excel Sync', icon: FileSpreadsheet },
    { to: '/notices', label: 'Notice Board', icon: Megaphone },
    { to: '/notifications', label: 'Notifications', icon: Bell },
    { to: '/faculty/support', label: 'Help & Support', icon: LifeBuoy },
  ],
  TG: [
    { to: '/tg', label: 'TG Overview', icon: LayoutDashboard },
    { to: '/tg/students', label: 'TG Students', icon: Users },
    { to: '/tg/excel', label: 'TG Excel Sync', icon: FileSpreadsheet },
    { to: '/notices', label: 'Notice Board', icon: Megaphone },
    { to: '/notifications', label: 'Notifications', icon: Bell },
    { to: '/tg/support', label: 'Help & Support', icon: LifeBuoy },
  ],
  STUDENT: [
    { to: '/student', label: 'My Clearance', icon: LayoutDashboard },
    { to: '/notices', label: 'Notice Board', icon: Megaphone },
    { to: '/notifications', label: 'Notifications', icon: Bell },
    { to: '/student/support', label: 'Help & Support', icon: LifeBuoy },
  ],
};

const ROLE_ORDER = ['HOD', 'FACULTY', 'TG', 'STUDENT'];

const ROLE_ICON: Record<string, React.ElementType> = {
  HOD: ShieldCheck,
  FACULTY: BookOpen,
  TG: Users,
  STUDENT: GraduationCap,
};

export function AppShell(): React.ReactElement {
  const { user, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  if (!user) return <></>;
  const isStaff = user.roles.some((r) => r === 'HOD' || r === 'FACULTY' || r === 'TG');
  // Scope sidebar links cleanly to the active workspace mode when user holds multiple roles.
  const orderedRoles = ROLE_ORDER.filter((r) => user.roles.includes(r as any));
  const primaryRole = orderedRoles[0] ?? user.roles[0];
  const activeModeRole =
    orderedRoles.find((r) => location.pathname.startsWith(`/${r.toLowerCase()}`)) ??
    (user.roles[0] && orderedRoles.includes(user.roles[0] as any) ? user.roles[0] : primaryRole);

  const items: Array<{ to: string; label: string; icon: React.ElementType }> =
    user.id === 'dbae1865-367c-49ab-a684-10c31d40965a' && activeModeRole === 'TG'
      ? [
          { to: '/tg/sem7', label: '7th Sem TG Portal', icon: GraduationCap },
          { to: '/tg/excel', label: 'TG Excel Sync', icon: FileSpreadsheet },
          { to: '/notices', label: 'Notice Board', icon: Megaphone },
          { to: '/notifications', label: 'Notifications', icon: Bell },
          { to: '/tg/support', label: 'Help & Support', icon: LifeBuoy },
        ]
      : NAV[activeModeRole] ?? NAV[primaryRole] ?? [];
  const RoleIcon = ROLE_ICON[activeModeRole] ?? ShieldCheck;
  const roleLabel = orderedRoles.join(' · ');

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden font-sans">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 w-64 bg-slate-900 transform transition-transform duration-200 ease-in-out
                    lg:translate-x-0 lg:static lg:shrink-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className="h-16 flex items-center px-5 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center">
              <RoleIcon className="w-4.5 h-4.5 text-white" size={18} />
            </div>
            <div className="min-w-0">
              <div className="text-white text-sm font-semibold leading-tight">No Dues System</div>
              <div className="text-slate-400 text-[10px] uppercase tracking-wider">{roleLabel} Workspace</div>
            </div>
          </div>
        </div>
        <nav className="p-3 space-y-1 flex-1">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                  isActive
                    ? 'bg-blue-600 text-white font-medium'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`
              }
            >
              <item.icon size={17} />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="px-4 py-3 border-t border-slate-800 absolute bottom-0 inset-x-0 space-y-1 bg-slate-900">
          {isStaff && (
            <button
              type="button"
              onClick={() => { setSidebarOpen(false); setSecurityOpen(true); }}
              className="flex items-center gap-2.5 text-slate-300 hover:text-white text-sm w-full px-2 py-2 rounded-lg hover:bg-slate-800 transition-colors"
            >
              <KeyRound size={16} />
              Account &amp; Password
            </button>
          )}
          <button
            onClick={handleLogout}
            className="flex items-center gap-2.5 text-slate-400 hover:text-white text-sm w-full px-2 py-2 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <LogOut size={16} />
            Sign out
          </button>
        </div>
      </aside>

      {/* Overlay for mobile */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-20 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-16 bg-white border-b border-slate-200 flex items-center justify-between px-4 sm:px-6 shrink-0">
          <div className="flex items-center gap-3">
            <button
              className="lg:hidden text-slate-600 hover:text-slate-900"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              {sidebarOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
            <div>
              <div className="text-sm font-semibold text-slate-900 leading-tight">{roleLabel} Workspace</div>
              <div className="text-[11px] text-slate-500">Academic session 2026-27</div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {/* Dual-Role Switcher Pill for Faculty + TG or HOD */}
            {orderedRoles.length > 1 && (
              <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                {orderedRoles.map((role) => {
                  const rolePrefix = `/${role.toLowerCase()}`;
                  const isActive = location.pathname.startsWith(rolePrefix);
                  const Icon = ROLE_ICON[role] ?? BookOpen;
                  const roleDisplayName =
                    role === 'FACULTY' ? 'Faculty Mode' :
                    role === 'TG' ? 'TG Mode' :
                    role === 'HOD' ? 'HOD Mode' : 'Student Mode';

                  return (
                    <button
                      key={role}
                      type="button"
                      onClick={() => {
                        if (!isActive) navigate(rolePrefix);
                      }}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                        isActive
                          ? 'bg-blue-600 text-white shadow-sm font-semibold'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
                      }`}
                      title={`Switch to ${roleDisplayName}`}
                    >
                      <Icon size={13} />
                      <span className="hidden sm:inline">{roleDisplayName}</span>
                      <span className="sm:hidden">{role}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <NotificationBell />
            {isStaff ? (
              <button
                type="button"
                onClick={() => setSecurityOpen(true)}
                className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/50 transition-colors text-left"
                title="Account Settings: Change Password or Login ID"
              >
                <div className="text-right hidden sm:block">
                  <div className="text-xs font-medium text-slate-800 flex items-center gap-1 justify-end">
                    <KeyRound size={11} className="text-blue-600" />
                    {user.fullName}
                  </div>
                  <div className="text-[10px] text-slate-500 uppercase tracking-wide">{user.roles.join(' · ')}</div>
                </div>
                <div className="w-8 h-8 rounded-full bg-slate-900 text-white flex items-center justify-center text-xs font-bold">
                  {user.fullName.split(' ').map((p) => p[0]).slice(0, 2).join('')}
                </div>
              </button>
            ) : (
              <>
                <div className="text-right hidden sm:block">
                  <div className="text-xs font-medium text-slate-800">{user.fullName}</div>
                  <div className="text-[10px] text-slate-500 uppercase tracking-wide">{user.roles.join(' · ')}</div>
                </div>
                <div className="w-9 h-9 rounded-full bg-slate-200 flex items-center justify-center text-xs font-bold text-slate-700">
                  {user.fullName.split(' ').map((p) => p[0]).slice(0, 2).join('')}
                </div>
              </>
            )}
          </div>
        </header>
        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-7xl mx-auto">
            <Outlet />
          </div>
        </main>
      </div>
      <AccountSecurityModal open={securityOpen} onClose={() => setSecurityOpen(false)} />
    </div>
  );
}
