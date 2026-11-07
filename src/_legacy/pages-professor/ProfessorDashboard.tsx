import React, { useState, useEffect } from 'react';
import { BookOpen, Users, CheckCircle2, Clock, AlertTriangle, ArrowRight, Calendar, FileText, Send } from 'lucide-react';
import api from '../../api/client';
import { StatCard } from '../../components/common/StatCard';
import { StatusBadge } from '../../components/common/StatusBadge';

interface ProfessorDashboardProps {
  onNavigateTab: (tab: string) => void;
}

export const ProfessorDashboard: React.FC<ProfessorDashboardProps> = ({ onNavigateTab }) => {
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.professor.getStats()
      .then(setStats)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Faculty Dashboard</h2>
          <p className="text-xs text-slate-500">Welcome, Prof. Neha Jain • Department of Artificial Intelligence & Data Science</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigateTab('attendance')}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <Calendar className="w-4 h-4" /> Take Attendance
          </button>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Assigned Subjects"
          value={stats?.assignedSubjectsCount || 2}
          subValue="Active Courses"
          subValueColor="blue"
          icon={<BookOpen className="w-6 h-6" />}
          iconBg="bg-blue-50"
          iconColor="text-blue-600"
        />

        <StatCard
          title="Total Students"
          value={stats?.totalStudents || 60}
          subValue="Section A"
          subValueColor="blue"
          icon={<Users className="w-6 h-6" />}
          iconBg="bg-purple-50"
          iconColor="text-purple-600"
        />

        <StatCard
          title="Average Attendance"
          value={`${stats?.avgAttendance || 82.4}%`}
          subValue="Required: 75%"
          subValueColor="green"
          icon={<CheckCircle2 className="w-6 h-6" />}
          iconBg="bg-emerald-50"
          iconColor="text-emerald-600"
        />

        <StatCard
          title="Cleared Students"
          value={stats?.clearedStudents || 48}
          subValue={`${stats?.pendingStudents || 12} Pending`}
          subValueColor="amber"
          icon={<Clock className="w-6 h-6" />}
          iconBg="bg-amber-50"
          iconColor="text-amber-600"
        />
      </div>

      {/* Subject-Wise Performance Summary */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Assigned Courses & Clearance Health</h3>
            <p className="text-xs text-slate-500">Live eligibility breakdown for your allocated sections</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {stats?.subjectSummaries?.map((sub: any, idx: number) => (
            <div key={idx} className="p-5 rounded-xl border border-slate-200 bg-slate-50/50 hover:bg-white hover:border-slate-300 transition-all space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-700">
                      {sub.code}
                    </span>
                    <span className="font-bold text-slate-800 text-sm">{sub.name}</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">Section {sub.sectionName} • {sub.totalStudents} Students Enrolled</p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2 text-center text-xs">
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <p className="text-slate-400 text-[10px]">Avg Attendance</p>
                  <p className="font-bold text-emerald-600 text-sm mt-0.5">{sub.avgAttendancePct}%</p>
                </div>
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <p className="text-slate-400 text-[10px]">Avg MST Score</p>
                  <p className="font-bold text-blue-600 text-sm mt-0.5">{sub.avgMstMarks} / 25</p>
                </div>
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <p className="text-slate-400 text-[10px]">Cleared</p>
                  <p className="font-bold text-emerald-600 text-sm mt-0.5">{sub.cleared} / {sub.totalStudents}</p>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-200/60 text-xs">
                <span className="text-rose-600 font-semibold">{sub.extraAssignment} Require Extra Assignment</span>
                <button
                  onClick={() => onNavigateTab('attendance')}
                  className="text-blue-600 font-bold hover:underline flex items-center gap-1"
                >
                  Manage Attendance <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

    </div>
  );
};

export default ProfessorDashboard;
