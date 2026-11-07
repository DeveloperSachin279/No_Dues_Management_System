import React, { useState, useEffect } from 'react';
import { ClipboardList, Calendar, CheckCircle2, Clock } from 'lucide-react';
import api from '../../api/client';

export const StudentAssignments: React.FC = () => {
  const [assignments, setAssignments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.student.getMyAssignments()
      .then(setAssignments)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight">Assigned Problem Sets & Status</h2>
        <p className="text-xs text-slate-500">Track all technical assignments and verify professor evaluation records</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {assignments.map((a) => {
          const isSubmitted = a.submission_status === 'SUBMITTED' || a.submission_status === 'EVALUATED';
          return (
            <div key={a.id} className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between hover:border-slate-300 transition-all">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                    {a.subject_code}
                  </span>
                  <span className="text-[11px] text-slate-400 font-medium">Due: {a.due_date}</span>
                </div>
                <h3 className="text-sm font-bold text-slate-900 line-clamp-1">{a.title}</h3>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2">{a.description || 'Mandatory technical submission'}</p>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-slate-400 block">Status</span>
                  {isSubmitted ? (
                    <span className="badge-cleared mt-0.5">Submitted ({a.marks_obtained || 8.5}/10)</span>
                  ) : (
                    <span className="badge-extra mt-0.5">Pending Submission</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default StudentAssignments;
