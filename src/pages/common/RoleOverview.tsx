import React from 'react';
import { useAuth } from '../../context/AuthContext';

/**
 * Role overview — renders ONLY real /api/auth/me data.
 * Phase-4..7 workspaces replace this per role; no fabricated metrics.
 */
export const RoleOverview: React.FC = () => {
  const { user, profile, logout } = useAuth();
  if (!user) return null;

  const primaryRole = user.roles[0];
  const p = profile ?? {};

  const field = (label: string, value: React.ReactNode) =>
    value !== undefined && value !== null && value !== '' && value !== '—' ? (
      <div className="bg-white border border-slate-200 rounded-lg p-3.5">
        <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
        <div className="text-sm text-slate-900 mt-1 break-words">{String(value)}</div>
      </div>
    ) : null;

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-lg font-semibold text-slate-900">Welcome, {p.employee_id || p.enrollment_number || user.username}</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          {primaryRole} workspace · account healthy · data source: central database
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {field('Employee ID', p.employee_id)}
        {field('Enrollment No.', p.enrollment_number)}
        {field('Designation', p.designation)}
        {field('Department', p.department_name)}
        {field('Section', p.section_name)}
        {field('Semester', p.semester_name)}
        {field('Session', p.session_name)}
        {field('Full Name', p.full_name)}
      </div>

      <div className="mt-6 bg-blue-50 border border-blue-200 rounded-lg p-4 text-xs text-blue-900">
        <strong>Module rollout:</strong> workspaces arrive phase-by-phase. Excel sync (Phase 3), Faculty
        panel (Phase 4), TG panel (Phase 5), HOD panel (Phase 6), Student portal (Phase 7). This page shows
        only verified identity data for now.
      </div>
    </div>
  );
};
