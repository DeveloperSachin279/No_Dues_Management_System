import React, { useState, useEffect } from 'react';
import { FileCheck2, Calendar } from 'lucide-react';
import api from '../../api/client';

export const StudentMST: React.FC = () => {
  const [records, setRecords] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.student.getMyMst()
      .then(setRecords)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight">Internal Assessment / MST Marks</h2>
        <p className="text-xs text-slate-500">Official Mid-Semester Test scores verified by assigned professors</p>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Assessment Ledger</h3>
          <span className="text-xs text-slate-400 font-medium">Read-Only View</span>
        </div>

        <div className="overflow-x-auto">
          <table className="erp-table text-xs">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Assessment</th>
                <th>Score Obtained</th>
                <th>Maximum Marks</th>
                <th>Evaluation Date</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {records.map((r, idx) => (
                <tr key={idx}>
                  <td className="font-bold text-slate-900">{r.subject_code} - {r.subject_name}</td>
                  <td className="font-semibold text-slate-700">{r.mst_name}</td>
                  <td className="font-mono text-sm font-bold text-blue-600">{r.marks_obtained}</td>
                  <td className="font-mono text-slate-500">{r.max_marks}</td>
                  <td className="font-mono text-slate-500">{r.date}</td>
                  <td>
                    {r.marks_obtained >= 15 ? (
                      <span className="badge-cleared">Passing</span>
                    ) : (
                      <span className="badge-extra">Below 15</span>
                    )}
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

export default StudentMST;
