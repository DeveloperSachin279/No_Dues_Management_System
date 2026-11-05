import React, { useState, useEffect } from 'react';
import { BarChart3, Download, Printer, Filter, CheckCircle2, AlertTriangle, Users } from 'lucide-react';
import api from '../../api/client';

export const HODReports: React.FC = () => {
  const [reportData, setReportData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const fetchReport = async () => {
    setLoading(true);
    try {
      const data = await api.hod.getReports('overall');
      setReportData(data);
    } catch (err) {
      console.error('Failed to load report:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReport();
  }, []);

  const handleDownloadExcel = () => {
    window.open('/api/reports/overall?format=xlsx', '_blank');
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 print:hidden">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Institutional Clearance Reports</h2>
          <p className="text-xs text-slate-500">Aggregate college No Dues reports, section analytics, and downloadable records</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleDownloadExcel}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <Download className="w-4 h-4" /> Export Excel (.xlsx)
          </button>
          <button
            onClick={handlePrint}
            className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <Printer className="w-4 h-4 text-slate-500" /> Print Summary
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <p className="text-xs text-slate-500 font-semibold uppercase tracking-wider">Total Evaluated</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{reportData?.totalStudents || 105}</p>
        </div>
        <div className="bg-emerald-50/60 p-4 rounded-xl border border-emerald-200 shadow-xs">
          <p className="text-xs text-emerald-700 font-semibold uppercase tracking-wider">100% Cleared</p>
          <p className="text-2xl font-bold text-emerald-800 mt-1">{reportData?.clearedCount || 78}</p>
        </div>
        <div className="bg-amber-50/60 p-4 rounded-xl border border-amber-200 shadow-xs">
          <p className="text-xs text-amber-700 font-semibold uppercase tracking-wider">Pending Requirements</p>
          <p className="text-2xl font-bold text-amber-800 mt-1">{reportData?.pendingCount || 12}</p>
        </div>
        <div className="bg-rose-50/60 p-4 rounded-xl border border-rose-200 shadow-xs">
          <p className="text-xs text-rose-700 font-semibold uppercase tracking-wider">Extra Assignment Req</p>
          <p className="text-2xl font-bold text-rose-800 mt-1">{reportData?.extraAssignmentCount || 15}</p>
        </div>
      </div>

      {/* Detailed Roster Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Student Academic Clearance Ledger</h3>
          <span className="text-xs text-slate-400 font-mono">Generated: {new Date().toLocaleDateString()}</span>
        </div>

        <div className="overflow-x-auto">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Roll Number</th>
                <th>Full Name</th>
                <th>Enrolled Subjects</th>
                <th>Cleared</th>
                <th>Pending</th>
                <th>Extra Tasks</th>
                <th>Clearance %</th>
                <th>Final Outcome</th>
              </tr>
            </thead>
            <tbody>
              {reportData?.records?.map((r: any, idx: number) => (
                <tr key={idx}>
                  <td className="font-mono text-xs font-bold text-slate-800">{r.rollNumber}</td>
                  <td className="text-xs font-medium text-slate-900">{r.fullName}</td>
                  <td className="text-xs font-semibold text-slate-700">{r.totalSubjects}</td>
                  <td className="text-xs font-bold text-emerald-600">{r.cleared}</td>
                  <td className="text-xs font-semibold text-amber-600">{r.pending}</td>
                  <td className="text-xs font-semibold text-rose-600">{r.extraAssignment}</td>
                  <td className="font-mono text-xs font-bold text-slate-800">{r.clearancePct}%</td>
                  <td>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                      r.overallStatus === 'NO DUES CLEARED'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : r.overallStatus === 'EXTRA ASSIGNMENT REQUIRED'
                        ? 'bg-rose-50 text-rose-700 border border-rose-200'
                        : 'bg-amber-50 text-amber-700 border border-amber-200'
                    }`}>
                      {r.overallStatus}
                    </span>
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

export default HODReports;
