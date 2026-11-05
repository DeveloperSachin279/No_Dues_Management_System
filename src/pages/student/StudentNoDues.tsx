import React, { useState, useEffect } from 'react';
import { Award, CheckCircle2, Clock, AlertTriangle, ShieldCheck, Printer } from 'lucide-react';
import api from '../../api/client';
import { StatusBadge } from '../../components/common/StatusBadge';
import { NoDuesCertificateModal } from '../../components/certificate/NoDuesCertificateModal';
import { CertificateData } from '../../types';

export const StudentNoDues: React.FC = () => {
  const [dashboardData, setDashboardData] = useState<any>(null);
  const [certificate, setCertificate] = useState<CertificateData | null>(null);
  const [showCertModal, setShowCertModal] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.student.getDashboard()
      .then(setDashboardData)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  const handleOpenCertificate = async () => {
    try {
      const cert = await api.student.getCertificate();
      setCertificate(cert);
      setShowCertModal(true);
    } catch (err: any) {
      alert(err.message || 'Certificate not available yet.');
    }
  };

  const summary = dashboardData?.summary || {};
  const isCleared = summary.overallStatus === 'NO DUES CLEARED';

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Official No Dues Clearance Status</h2>
          <p className="text-xs text-slate-500">Live academic clearance verification across all registered semester subjects</p>
        </div>
        {isCleared && (
          <button
            onClick={handleOpenCertificate}
            className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-md shadow-emerald-500/20 transition-all"
          >
            <Award className="w-4 h-4 text-amber-300" /> View & Print Certificate
          </button>
        )}
      </div>

      {/* Main Status Hero Card */}
      <div className={`p-6 sm:p-8 rounded-2xl border ${
        isCleared ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900' : 'bg-amber-50/70 border-amber-200 text-amber-900'
      } shadow-xs flex flex-col sm:flex-row items-center justify-between gap-6`}>
        <div className="space-y-2 text-center sm:text-left">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/80 border text-xs font-bold shadow-xs">
            {isCleared ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <Clock className="w-4 h-4 text-amber-600" />}
            <span>{summary.overallStatus}</span>
          </div>
          <h3 className="text-2xl font-black tracking-tight">
            {isCleared ? 'Congratulations! All Academic Dues Cleared.' : 'Clearance is Currently Pending.'}
          </h3>
          <p className="text-xs max-w-xl opacity-90 leading-relaxed">
            {isCleared
              ? 'You have fully satisfied attendance minimums, MST internal assessments, and mandatory technical assignments across all enrolled subjects. Your verified clearance certificate has been generated.'
              : `You have cleared ${summary.cleared} out of ${summary.totalSubjects} subjects. Please review the pending requirements below and consult your course instructors.`}
          </p>
        </div>

        <div className="shrink-0 text-center bg-white/90 p-5 rounded-2xl border border-white shadow-xs">
          <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Clearance Rate</p>
          <p className="text-3xl font-black text-slate-900 mt-1">{summary.overallEligibilityPct}%</p>
          <p className="text-xs text-slate-600 mt-0.5">{summary.cleared} / {summary.totalSubjects} Subjects</p>
        </div>
      </div>

      {/* Subject-Wise Clearance Ledger */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Subject-by-Subject Standing</h3>
          <span className="text-xs text-slate-400 font-mono">Semester 3</span>
        </div>

        <div className="overflow-x-auto">
          <table className="erp-table text-xs">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Instructor</th>
                <th>Attendance</th>
                <th>MST Score</th>
                <th>Assignments</th>
                <th>Status</th>
                <th>Remark</th>
              </tr>
            </thead>
            <tbody>
              {dashboardData?.subjects?.map((sub: any, idx: number) => (
                <tr key={idx}>
                  <td className="font-bold text-slate-900">
                    <span className="font-mono text-blue-600 mr-1">{sub.code}</span>
                    <span>{sub.name}</span>
                  </td>
                  <td className="text-slate-600">{sub.teacherName}</td>
                  <td>
                    <span className={`px-2 py-0.5 rounded-full font-bold ${
                      sub.attendancePct >= sub.minAttendancePct ? 'text-emerald-700 bg-emerald-50' : 'text-rose-700 bg-rose-50'
                    }`}>
                      {sub.attendancePct}%
                    </span>
                  </td>
                  <td className="font-mono font-semibold text-slate-800">{sub.mstFinalMarks}/25</td>
                  <td className="font-mono font-semibold text-slate-800">{sub.assignmentsCompleted}/{sub.assignmentsRequired}</td>
                  <td>
                    <StatusBadge status={sub.status} size="sm" />
                  </td>
                  <td className="text-xs text-slate-500 max-w-xs">
                    {sub.failedReasons?.length > 0 ? (
                      <span className="text-rose-600 font-medium">{sub.failedReasons.join(' | ')}</span>
                    ) : (
                      <span className="text-emerald-600 font-medium">All criteria satisfied</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Certificate Modal */}
      <NoDuesCertificateModal
        isOpen={showCertModal}
        onClose={() => setShowCertModal(false)}
        certificate={certificate}
      />

    </div>
  );
};

export default StudentNoDues;
