import React, { useState, useEffect } from 'react';
import { FolderPlus, Search, Edit2, CheckCircle2, Clock, AlertTriangle, Calendar, X } from 'lucide-react';
import api from '../../api/client';
import { StatusBadge } from '../../components/common/StatusBadge';

export const ProfessorExtraAssignments: React.FC = () => {
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Edit Task Modal
  const [editingTask, setEditingTask] = useState<any>(null);
  const [taskStatus, setTaskStatus] = useState<string>('REQUIRED');
  const [taskTitle, setTaskTitle] = useState<string>('');
  const [taskDescription, setTaskDescription] = useState<string>('');
  const [taskDueDate, setTaskDueDate] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState('');

  const fetchTasks = async () => {
    setLoading(true);
    try {
      const data = await api.professor.getExtraAssignments();
      setTasks(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTasks();
  }, []);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask) return;
    try {
      await api.professor.updateExtraAssignment(editingTask.id, {
        status: taskStatus,
        title: taskTitle,
        description: taskDescription,
        dueDate: taskDueDate
      });

      setSuccessMsg(
        taskStatus === 'COMPLETED'
          ? 'Extra task marked COMPLETED! Student subject eligibility automatically CLEARED!'
          : 'Task details updated.'
      );
      setEditingTask(null);
      fetchTasks();
      setTimeout(() => setSuccessMsg(''), 5000);
    } catch (err: any) {
      alert(err.message || 'Failed to update extra assignment');
    }
  };

  const filteredTasks = tasks.filter(t =>
    t.roll_number.toLowerCase().includes(search.toLowerCase()) ||
    t.student_name.toLowerCase().includes(search.toLowerCase()) ||
    t.subject_code.toLowerCase().includes(search.toLowerCase()) ||
    t.reason.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Extra Assignment Management</h2>
          <p className="text-xs text-slate-500">Assign remedial projects to students who failed attendance or MST thresholds</p>
        </div>
        <div className="text-xs font-semibold px-3 py-1.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl">
          {tasks.length} Active Remedial Requirement(s)
        </div>
      </div>

      {successMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2 animate-fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Search */}
      <div className="bg-white p-3 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
        <div className="relative w-full max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by student, roll number, or reason..."
            className="w-full pl-9 pr-4 py-1.5 rounded-lg border border-slate-200 text-xs"
          />
        </div>
        <span className="text-xs text-slate-500">{filteredTasks.length} tasks</span>
      </div>

      {/* Tasks Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Subject</th>
                <th>Failed Criteria</th>
                <th>Trigger Reason</th>
                <th>Assigned Task</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-8 text-slate-400">
                    No extra assignment requirements found.
                  </td>
                </tr>
              ) : (
                filteredTasks.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <div>
                        <p className="font-mono text-xs font-bold text-slate-800">{t.roll_number}</p>
                        <p className="text-xs font-semibold text-slate-900">{t.student_name}</p>
                      </div>
                    </td>
                    <td>
                      <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                        {t.subject_code}
                      </span>
                    </td>
                    <td>
                      <span className="text-xs font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                        {t.failed_criteria}
                      </span>
                    </td>
                    <td className="text-xs text-slate-600 max-w-xs">{t.reason}</td>
                    <td className="text-xs text-slate-800">
                      {t.title ? (
                        <div>
                          <p className="font-bold text-slate-900">{t.title}</p>
                          <p className="text-[10px] text-slate-400">Due: {t.due_date || 'N/A'}</p>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400 italic">Topic not yet assigned</span>
                      )}
                    </td>
                    <td>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                        t.status === 'COMPLETED'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : t.status === 'SUBMITTED'
                          ? 'bg-blue-50 text-blue-700 border border-blue-200'
                          : t.status === 'ASSIGNED'
                          ? 'bg-amber-50 text-amber-700 border border-amber-200'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}>
                        {t.status}
                      </span>
                    </td>
                    <td>
                      <button
                        onClick={() => {
                          setEditingTask(t);
                          setTaskStatus(t.status);
                          setTaskTitle(t.title || 'Remedial Research Paper / Problem Set');
                          setTaskDescription(t.description || 'Complete comprehensive problem set covering missed lectures');
                          setTaskDueDate(t.due_date || '2026-10-28');
                        }}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-blue-50 hover:text-blue-600 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors"
                      >
                        <Edit2 className="w-3 h-3" /> Manage
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Extra Task Modal */}
      {editingTask && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg p-6 animate-fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Manage Extra Assignment</h3>
                <p className="text-xs text-slate-500">
                  {editingTask.roll_number} - {editingTask.student_name} ({editingTask.subject_code})
                </p>
              </div>
              <button onClick={() => setEditingTask(null)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdate} className="space-y-3.5 text-xs">
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 space-y-1">
                <p className="font-bold text-[11px]">Failed Criteria Breakdown:</p>
                <p className="text-xs">{editingTask.reason}</p>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Status</label>
                <select
                  value={taskStatus}
                  onChange={(e) => setTaskStatus(e.target.value)}
                  className="w-full px-3 py-2 border rounded-xl bg-white font-bold text-slate-800"
                >
                  <option value="REQUIRED">REQUIRED (Pending Professor Assignment)</option>
                  <option value="ASSIGNED">ASSIGNED (Assigned to Student)</option>
                  <option value="SUBMITTED">SUBMITTED (Student Turned in Work)</option>
                  <option value="COMPLETED">COMPLETED (Approved - Clears Subject Clearance!)</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
                {taskStatus === 'COMPLETED' && (
                  <p className="text-[11px] text-emerald-600 font-semibold mt-1">
                    ✓ Marking COMPLETED will immediately grant subject clearance and update institutional No Dues status!
                  </p>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Task Title</label>
                <input
                  type="text"
                  required
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  className="w-full px-3 py-2 border rounded-xl"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Instructions / Scope</label>
                <textarea
                  rows={3}
                  value={taskDescription}
                  onChange={(e) => setTaskDescription(e.target.value)}
                  className="w-full px-3 py-2 border rounded-xl"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Submission Deadline</label>
                <input
                  type="date"
                  value={taskDueDate}
                  onChange={(e) => setTaskDueDate(e.target.value)}
                  className="w-full px-3 py-2 border rounded-xl font-mono"
                />
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingTask(null)}
                  className="px-4 py-2 border rounded-xl font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold shadow-xs"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

export default ProfessorExtraAssignments;
