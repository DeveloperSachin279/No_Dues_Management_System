import React, { useState, useEffect } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ChevronRight,
  Award,
  Bell,
  ArrowRight,
  FileText,
  Calendar,
  Layers,
  X
} from 'lucide-react';
import api from '../../api/client';
import { StatusBadge } from '../../components/common/StatusBadge';
import { NoDuesCertificateModal } from '../../components/certificate/NoDuesCertificateModal';
import { CertificateData } from '../../types';

export const StudentDashboard: React.FC = () => {
  const [dashboardData, setDashboardData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Modals
  const [selectedSubject, setSelectedSubject] = useState<any>(null);
  const [certificateData, setCertificateData] = useState<CertificateData | null>(null);
  const [showCertificateModal, setShowCertificateModal] = useState(false);

  const fetchDashboard = async () => {
    setLoading(true);
    try {
      const data = await api.student.getDashboard();
      setDashboardData(data);
    } catch (err) {
      console.error('Failed to load student dashboard:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
  }, []);

  const handleOpenCertificate = async () => {
    try {
      const cert = await api.student.getCertificate();
      setCertificateData(cert);
      setShowCertificateModal(true);
    } catch (err: any) {
      alert(err.message || 'Certificate not available yet.');
    }
  };

  const summary = dashboardData?.summary || {
    totalSubjects: 8,
    cleared: 5,
    pending: 3,
    extraAssignment: 1,
    overallEligibilityPct: 62.5,
    overallStatus: 'PENDING'
  };

  const isFullyCleared = summary.overallStatus === 'NO DUES CLEARED';

  return (
    <div className="space-y-6">
      
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Student Dashboard</h2>
          <p className="text-xs text-slate-500">
            Welcome, Aarav Sharma (23AID001) • Semester 3 • Artificial Intelligence & Data Science
          </p>
        </div>
        {isFullyCleared ? (
          <button
            onClick={handleOpenCertificate}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md shadow-emerald-500/20 transition-all animate-pulse"
          >
            <Award className="w-4 h-4 text-amber-300" /> Download No Dues Certificate
          </button>
        ) : (
          <div className="px-3 py-1.5 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs font-semibold flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-amber-600" />
            <span>Clearance in Progress ({summary.cleared}/{summary.totalSubjects} Cleared)</span>
          </div>
        )}
      </div>

      {/* Top Cards Row matching Image 3 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Subjects */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-500 font-medium">Total Subjects</p>
            <p className="text-2xl font-black text-slate-900 mt-0.5">{summary.totalSubjects}</p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <BookOpen className="w-6 h-6" />
          </div>
        </div>

        {/* No Dues Cleared */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-xs text-emerald-600 font-medium">No Dues Cleared</p>
            <p className="text-2xl font-black text-emerald-800 mt-0.5">{summary.cleared}</p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <CheckCircle2 className="w-6 h-6" />
          </div>
        </div>

        {/* Pending */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-xs text-rose-600 font-medium">Pending</p>
            <p className="text-2xl font-black text-rose-800 mt-0.5">{summary.pending}</p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
        </div>

        {/* Overall Eligibility Progress */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500 font-medium">Overall Eligibility</p>
            <span className="text-sm font-black text-slate-900">{summary.overallEligibilityPct}%</span>
          </div>
          <div className="w-full bg-slate-100 rounded-full h-2.5 mt-3 overflow-hidden">
            <div
              className={`h-2.5 rounded-full transition-all duration-500 ${
                isFullyCleared ? 'bg-emerald-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${summary.overallEligibilityPct}%` }}
            ></div>
          </div>
        </div>
      </div>

      {/* Subjects Overview Table matching Image 3 */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-5 border-b border-slate-100">
          <h3 className="text-sm font-bold text-slate-900">Subjects Overview</h3>
          <p className="text-xs text-slate-500">Live attendance, MST scores, and assignment submission criteria</p>
        </div>

        <div className="overflow-x-auto">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Teacher</th>
                <th>Attendance</th>
                <th>MST Marks</th>
                <th>Assignments</th>
                <th>Status</th>
                <th className="text-right">Details</th>
              </tr>
            </thead>
            <tbody>
              {dashboardData?.subjects?.map((sub: any, idx: number) => (
                <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                  <td className="font-bold text-slate-900 text-xs">
                    <span className="font-mono text-blue-600 mr-1.5">{sub.code}</span>
                    <span>{sub.name}</span>
                  </td>
                  <td className="text-xs text-slate-600">{sub.teacherName}</td>
                  <td>
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                      sub.attendancePct >= sub.minAttendancePct
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : sub.attendancePct >= 70
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}>
                      {sub.attendancePct}%
                    </span>
                  </td>
                  <td>
                    <span className="font-mono text-xs font-semibold text-slate-800">
                      {sub.mstFinalMarks} / {sub.mstMaxMarks}
                    </span>
                  </td>
                  <td>
                    <span className="font-mono text-xs font-semibold text-slate-800">
                      {sub.assignmentsCompleted} / {sub.assignmentsRequired}
                    </span>
                  </td>
                  <td>
                    <StatusBadge status={sub.status} size="sm" />
                  </td>
                  <td className="text-right">
                    <button
                      onClick={() => setSelectedSubject(sub)}
                      className="p-1 hover:text-blue-600 hover:bg-slate-100 rounded text-slate-400"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom Row: Recent Updates & Pending Requirements matching Image 3 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* Recent Updates */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900">Recent Updates</h3>
          <div className="space-y-3">
            <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs">
              <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                <FileText className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-bold text-slate-800">New Assignment: DBMS Assignment 6</p>
                <p className="text-[11px] text-slate-400">Transactions & Concurrency Control</p>
              </div>
              <span className="text-[10px] text-slate-400 whitespace-nowrap">2 days ago</span>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs">
              <div className="w-8 h-8 rounded-lg bg-purple-100 text-purple-600 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-bold text-slate-800">MST Marks Updated: OS (18/25)</p>
                <p className="text-[11px] text-slate-400">Evaluated by Dr. Amit Sharma</p>
              </div>
              <span className="text-[10px] text-slate-400 whitespace-nowrap">3 days ago</span>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs">
              <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
                <Calendar className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-bold text-slate-800">Attendance Updated: Maths-3 (72%)</p>
                <p className="text-[11px] text-slate-400">Prof. Rajesh Kumar marked session</p>
              </div>
              <span className="text-[10px] text-slate-400 whitespace-nowrap">4 days ago</span>
            </div>
          </div>
        </div>

        {/* Pending Requirements (Styled in soft rose alert card matching screenshot) */}
        <div className="bg-rose-50/70 rounded-2xl border border-rose-200/90 p-5 shadow-xs space-y-4">
          <div>
            <h3 className="text-sm font-bold text-rose-900 underline decoration-rose-300 underline-offset-4">
              Pending Requirements
            </h3>
            <p className="text-xs text-rose-700/80 mt-1">Actions required to achieve 100% No Dues clearance</p>
          </div>

          <div className="space-y-3">
            <div className="flex items-start gap-2.5 text-xs text-rose-900 font-semibold bg-white/70 p-3 rounded-xl border border-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>DSA: Attendance below 75% threshold</span>
            </div>

            <div className="flex items-start gap-2.5 text-xs text-rose-900 font-semibold bg-white/70 p-3 rounded-xl border border-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>Maths-3: MST marks below minimum passing score of 15/25</span>
            </div>

            <div className="flex items-start gap-2.5 text-xs text-rose-900 font-semibold bg-white/70 p-3 rounded-xl border border-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>CN: Complete remaining 4 assignments (Submitted 4/8)</span>
            </div>
          </div>
        </div>

      </div>

      {/* Modal: Subject Clearance Drilldown */}
      {selectedSubject && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg p-6 animate-fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{selectedSubject.code} - {selectedSubject.name}</h3>
                <p className="text-xs text-slate-500">Taught by {selectedSubject.teacherName}</p>
              </div>
              <button onClick={() => setSelectedSubject(null)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <p className="text-[10px] text-slate-400">Attendance</p>
                  <p className="text-sm font-bold text-slate-800 mt-0.5">{selectedSubject.attendancePct}%</p>
                  <p className="text-[9px] text-slate-500">Req: {selectedSubject.minAttendancePct}%</p>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <p className="text-[10px] text-slate-400">MST Score</p>
                  <p className="text-sm font-bold text-slate-800 mt-0.5">{selectedSubject.mstFinalMarks}/25</p>
                  <p className="text-[9px] text-slate-500">Req: {selectedSubject.minMstMarks}/25</p>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <p className="text-[10px] text-slate-400">Assignments</p>
                  <p className="text-sm font-bold text-slate-800 mt-0.5">{selectedSubject.assignmentsCompleted}/{selectedSubject.assignmentsRequired}</p>
                  <p className="text-[9px] text-slate-500">Req: {selectedSubject.assignmentsRequired}</p>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 space-y-2">
                <p className="font-bold text-slate-900">Eligibility Status:</p>
                <StatusBadge status={selectedSubject.status} />

                {selectedSubject.failedReasons?.length > 0 && (
                  <div className="pt-2 text-rose-700 space-y-1">
                    <p className="font-bold text-[11px]">Unmet Requirements:</p>
                    <ul className="list-disc list-inside space-y-0.5 text-[11px]">
                      {selectedSubject.failedReasons.map((r: string, idx: number) => (
                        <li key={idx}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-100">
                <button
                  onClick={() => setSelectedSubject(null)}
                  className="px-5 py-2 bg-slate-800 text-white rounded-xl text-xs font-semibold"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* No Dues Certificate Modal */}
      <NoDuesCertificateModal
        isOpen={showCertificateModal}
        onClose={() => setShowCertificateModal(false)}
        certificate={certificateData}
      />

    </div>
  );
};

export default StudentDashboard;
