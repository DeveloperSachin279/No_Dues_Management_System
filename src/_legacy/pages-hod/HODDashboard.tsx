import React, { useState, useEffect } from 'react';
import {
  Users,
  GraduationCap,
  BookOpen,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Edit2,
  Trash2,
  ArrowRight,
  FileSpreadsheet,
  SlidersHorizontal,
  BarChart3,
  UserPlus
} from 'lucide-react';
import { StatCard } from '../../components/common/StatCard';
import { StatusBadge } from '../../components/common/StatusBadge';
import { DonutChart } from '../../components/charts/DonutChart';
import api from '../../api/client';
import { ExcelUploadModal } from '../../components/excel/ExcelUploadModal';

interface HODDashboardProps {
  onNavigateTab: (tab: string) => void;
}

export const HODDashboard: React.FC<HODDashboardProps> = ({ onNavigateTab }) => {
  const [stats, setStats] = useState<any>(null);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showUploadModal, setShowUploadModal] = useState(false);

  const fetchDashboardData = async () => {
    setLoading(true);
    try {
      const [sData, tData] = await Promise.all([
        api.hod.getStats(),
        api.hod.getTeachers()
      ]);
      setStats(sData);
      setTeachers(tData);
    } catch (err) {
      console.error('Failed to load HOD stats:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, []);

  const clearanceData = [
    { name: 'Cleared', value: stats?.clearedStudents || 362, color: '#10b981' },
    { name: 'Pending / Extra', value: stats?.pendingStudents || 118, color: '#f43f5e' }
  ];

  return (
    <div className="space-y-6">
      
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-slate-900 tracking-tight">HOD Dashboard</h2>
          <p className="text-xs text-slate-500">Welcome, Dr. Amit Sharma (Head of Department - Academic Operations)</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigateTab('teachers')}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <UserPlus className="w-4 h-4" /> Add Teacher
          </button>
          <button
            onClick={() => setShowUploadModal(true)}
            className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Upload Students
          </button>
        </div>
      </div>

      {/* Metric Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard
          title="Total Students"
          value={stats?.totalStudents || 105}
          subValue="Enrolled"
          subValueColor="blue"
          icon={<Users className="w-6 h-6" />}
          iconBg="bg-blue-50"
          iconColor="text-blue-600"
        />

        <StatCard
          title="Total Teachers"
          value={stats?.totalProfessors || 5}
          subValue="Faculty"
          subValueColor="blue"
          icon={<GraduationCap className="w-6 h-6" />}
          iconBg="bg-amber-50"
          iconColor="text-amber-600"
        />

        <StatCard
          title="Total Subjects"
          value={stats?.totalSubjects || 8}
          subValue="Sem 3"
          subValueColor="slate"
          icon={<BookOpen className="w-6 h-6" />}
          iconBg="bg-purple-50"
          iconColor="text-purple-600"
        />

        <StatCard
          title="No Dues Cleared"
          value={stats?.clearedStudents || 78}
          subValue={`${stats?.overallClearancePct || 74.3}%`}
          subValueColor="green"
          icon={<CheckCircle2 className="w-6 h-6" />}
          iconBg="bg-emerald-50"
          iconColor="text-emerald-600"
        />

        <StatCard
          title="Pending No Dues"
          value={stats?.pendingStudents || 27}
          subValue={`${(100 - (stats?.overallClearancePct || 74.3)).toFixed(1)}%`}
          subValueColor="red"
          icon={<AlertTriangle className="w-6 h-6" />}
          iconBg="bg-rose-50"
          iconColor="text-rose-600"
        />
      </div>

      {/* Main Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Left 2 Cols: Teachers Overview Table */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Teachers Overview</h3>
                <p className="text-xs text-slate-500">Academic assignments and section performance tracking</p>
              </div>
              <button
                onClick={() => onNavigateTab('teachers')}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1"
              >
                <span>View All ({teachers.length})</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="erp-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Employee ID</th>
                    <th>Subjects</th>
                    <th>Sections</th>
                    <th>Students</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {teachers.slice(0, 5).map((t) => (
                    <tr key={t.id}>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center shrink-0">
                            {t.fullName.charAt(0)}
                          </div>
                          <div>
                            <p className="font-semibold text-slate-900 text-xs">{t.fullName}</p>
                            <p className="text-[10px] text-slate-400">{t.designation}</p>
                          </div>
                        </div>
                      </td>
                      <td className="font-mono text-xs text-slate-600">{t.employeeId}</td>
                      <td className="text-xs">
                        {t.assignedSubjects?.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {t.assignedSubjects.map((s: any, idx: number) => (
                              <span key={idx} className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded text-[10px] font-mono">
                                {s.subject_code}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-400">None</span>
                        )}
                      </td>
                      <td className="text-xs font-medium text-slate-700">
                        {Array.from(new Set(t.assignedSubjects?.map((s: any) => s.section_name) || [])).join(', ') || 'A'}
                      </td>
                      <td className="text-xs font-semibold text-slate-800">{t.totalStudents || 60}</td>
                      <td>
                        <StatusBadge status={t.status} size="sm" showIcon={false} />
                      </td>
                      <td>
                        <div className="flex items-center gap-1.5 text-slate-400">
                          <button
                            onClick={() => onNavigateTab('teachers')}
                            className="p-1 hover:text-blue-600 hover:bg-slate-100 rounded"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right Column: Clearance Donut & Quick Actions */}
        <div className="space-y-6">
          
          {/* No Dues Status Donut Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
            <h3 className="text-sm font-bold text-slate-900 mb-1">No Dues Status (Overall)</h3>
            <p className="text-xs text-slate-500 mb-4">Live eligibility calculation across all subjects</p>

            <DonutChart
              data={clearanceData}
              centerLabel={`${stats?.overallClearancePct || 75.4}%`}
              centerSublabel="Cleared"
              height={170}
            />

            <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-2 gap-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-emerald-500"></span>
                <div>
                  <p className="text-slate-500">Cleared</p>
                  <p className="font-bold text-slate-800">{stats?.clearedStudents || 78}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-rose-500"></span>
                <div>
                  <p className="text-slate-500">Pending</p>
                  <p className="font-bold text-slate-800">{stats?.pendingStudents || 27}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Quick Actions Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Quick Actions</h3>
            <div className="space-y-2">
              <button
                onClick={() => onNavigateTab('teachers')}
                className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-100 bg-slate-50/50 hover:bg-blue-50/50 hover:border-blue-200 transition-all text-left text-xs font-semibold text-slate-800"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center">
                    <UserPlus className="w-3.5 h-3.5" />
                  </div>
                  <span>Add New Teacher</span>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>

              <button
                onClick={() => setShowUploadModal(true)}
                className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-100 bg-slate-50/50 hover:bg-emerald-50/50 hover:border-emerald-200 transition-all text-left text-xs font-semibold text-slate-800"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-600 flex items-center justify-center">
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                  </div>
                  <span>Upload Students (Excel)</span>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>

              <button
                onClick={() => onNavigateTab('criteria')}
                className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-100 bg-slate-50/50 hover:bg-purple-50/50 hover:border-purple-200 transition-all text-left text-xs font-semibold text-slate-800"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-purple-100 text-purple-600 flex items-center justify-center">
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </div>
                  <span>Set Subject Criteria</span>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>

              <button
                onClick={() => onNavigateTab('reports')}
                className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-100 bg-slate-50/50 hover:bg-indigo-50/50 hover:border-indigo-200 transition-all text-left text-xs font-semibold text-slate-800"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-600 flex items-center justify-center">
                    <BarChart3 className="w-3.5 h-3.5" />
                  </div>
                  <span>Generate Reports</span>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
            </div>
          </div>

        </div>

      </div>

      {/* Excel Upload Modal */}
      <ExcelUploadModal
        isOpen={showUploadModal}
        onClose={() => setShowUploadModal(false)}
        type="students"
        onSuccess={() => fetchDashboardData()}
      />

    </div>
  );
};

export default HODDashboard;
