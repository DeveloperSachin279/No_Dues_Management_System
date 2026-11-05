import React, { useState, useEffect } from 'react';
import { Calendar, CheckCircle2, XCircle, Clock } from 'lucide-react';
import api from '../../api/client';
import { StatusBadge } from '../../components/common/StatusBadge';

export const StudentAttendance: React.FC = () => {
  const [attendanceData, setAttendanceData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.student.getMyAttendance()
      .then(setAttendanceData)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  const summary = attendanceData?.summary || {
    totalClasses: 0,
    present: 0,
    absent: 0,
    leave: 0,
    attendancePct: 100,
    requiredPct: 75
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight">Lecture Attendance History</h2>
        <p className="text-xs text-slate-500">Official log of class attendance across all enrolled theory, lab, and tutorial sessions</p>
      </div>

      {/* Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <p className="text-xs text-slate-400 font-semibold uppercase">Total Sessions</p>
          <p className="text-2xl font-bold text-slate-900 mt-0.5">{summary.totalClasses}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <p className="text-xs text-emerald-600 font-semibold uppercase">Attended</p>
          <p className="text-2xl font-bold text-emerald-700 mt-0.5">{summary.present}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <p className="text-xs text-rose-600 font-semibold uppercase">Missed</p>
          <p className="text-2xl font-bold text-rose-700 mt-0.5">{summary.absent}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <p className="text-xs text-blue-600 font-semibold uppercase">Attendance %</p>
          <p className={`text-2xl font-bold mt-0.5 ${summary.attendancePct >= summary.requiredPct ? 'text-emerald-700' : 'text-rose-700'}`}>
            {summary.attendancePct}%
          </p>
        </div>
      </div>

      {/* History Ledger Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Session Breakdown</h3>
          <span className="text-xs text-slate-400 font-medium">Read-Only Academic Record</span>
        </div>

        <div className="overflow-x-auto">
          <table className="erp-table text-xs">
            <thead>
              <tr>
                <th>Date</th>
                <th>Subject</th>
                <th>Lecture Type</th>
                <th>Instructor</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {attendanceData?.history?.map((h: any, idx: number) => (
                <tr key={idx}>
                  <td className="font-mono font-semibold text-slate-800">{h.date}</td>
                  <td className="font-semibold text-slate-900">{h.subject_code} - {h.subject_name}</td>
                  <td>{h.lecture_type}</td>
                  <td className="text-slate-500">{h.taken_by_name || 'Prof. Faculty'}</td>
                  <td>
                    <StatusBadge status={h.status} size="sm" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default StudentAttendance;
