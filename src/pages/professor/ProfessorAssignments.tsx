import React, { useState, useEffect } from 'react';
import { ClipboardList, Plus, Search, Calendar, CheckCircle2, Clock, Users, X } from 'lucide-react';
import api from '../../api/client';

export const ProfessorAssignments: React.FC = () => {
  const [subjects, setSubjects] = useState<any[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState<number>(1);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Submissions Modal
  const [activeAssignment, setActiveAssignment] = useState<any>(null);
  const [submissions, setSubmissions] = useState<any[]>([]);
  const [showSubmissionsModal, setShowSubmissionsModal] = useState(false);

  // Create Assignment Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    maxMarks: 10,
    dueDate: '2026-10-25'
  });

  const fetchSubjects = async () => {
    try {
      const subs = await api.professor.getMySubjects();
      setSubjects(subs);
      if (subs.length > 0) setSelectedSubjectId(subs[0].subject_id);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchAssignments = async () => {
    if (!selectedSubjectId) return;
    setLoading(true);
    try {
      const data = await api.professor.getAssignments(selectedSubjectId);
      setAssignments(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSubjects();
  }, []);

  useEffect(() => {
    if (selectedSubjectId) {
      fetchAssignments();
    }
  }, [selectedSubjectId]);

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.professor.createAssignment({
        subjectId: selectedSubjectId,
        ...formData
      });
      setShowCreateModal(false);
      setFormData({
        title: '',
        description: '',
        maxMarks: 10,
        dueDate: '2026-10-25'
      });
      fetchAssignments();
    } catch (err: any) {
      alert(err.message || 'Failed to create assignment');
    }
  };

  const openSubmissions = async (assignment: any) => {
    setActiveAssignment(assignment);
    try {
      const subs = await api.professor.getAssignmentSubmissions(assignment.id);
      setSubmissions(subs);
      setShowSubmissionsModal(true);
    } catch (err: any) {
      alert(err.message || 'Failed to fetch submissions');
    }
  };

  const toggleSubmissionStatus = async (studentId: number, currentStatus: string) => {
    const nextStatus = currentStatus === 'EVALUATED' || currentStatus === 'SUBMITTED' ? 'NOT_SUBMITTED' : 'SUBMITTED';
    try {
      await api.professor.updateSubmissionStatus({
        assignmentId: activeAssignment.id,
        studentId,
        status: nextStatus,
        marks: nextStatus === 'SUBMITTED' ? 8.5 : 0
      });

      setSubmissions(prev =>
        prev.map(s => (s.student_id === studentId ? { ...s, status: nextStatus, marks: nextStatus === 'SUBMITTED' ? 8.5 : 0 } : s))
      );
      fetchAssignments();
    } catch (err: any) {
      alert(err.message || 'Failed to update submission status');
    }
  };

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Assignment Management</h2>
          <p className="text-xs text-slate-500">Create problem sets, track submissions, and evaluate academic completion rates</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedSubjectId}
            onChange={(e) => setSelectedSubjectId(Number(e.target.value))}
            className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 shadow-xs"
          >
            {subjects.map(s => (
              <option key={s.subject_id} value={s.subject_id}>
                {s.code} - {s.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => setShowCreateModal(true)}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4" /> New Assignment
          </button>
        </div>
      </div>

      {/* Assignments Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {assignments.map((a) => {
          const completionPct = a.totalCount > 0 ? Math.round((a.submittedCount / a.totalCount) * 100) : 0;
          return (
            <div key={a.id} className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between hover:border-slate-300 transition-all">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                    Max: {a.max_marks} Marks
                  </span>
                  <span className="text-[11px] text-slate-500 flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-slate-400" /> Due: {a.due_date}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-slate-900 leading-snug">{a.title}</h3>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2">{a.description || 'No description provided'}</p>

                {/* Completion Progress Bar */}
                <div className="mt-4 pt-3 border-t border-slate-100">
                  <div className="flex justify-between text-xs font-semibold text-slate-600 mb-1">
                    <span>Submissions</span>
                    <span className="text-slate-900">{a.submittedCount} / {a.totalCount} ({completionPct}%)</span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-2">
                    <div className="bg-emerald-500 h-2 rounded-full" style={{ width: `${completionPct}%` }}></div>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex justify-end">
                <button
                  onClick={() => openSubmissions(a)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-blue-50 hover:text-blue-600 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors"
                >
                  <Users className="w-3.5 h-3.5" /> View Submissions
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal: Create Assignment */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg p-6 animate-fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <h3 className="text-sm font-bold text-slate-900">Create Academic Assignment</h3>
              <button onClick={() => setShowCreateModal(false)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateAssignment} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Assignment Title</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Relational Calculus & Query Optimization"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  className="w-full px-3 py-2 border rounded-xl"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Description / Instructions</label>
                <textarea
                  rows={3}
                  placeholder="State the questions, references, or submission expectations..."
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  className="w-full px-3 py-2 border rounded-xl"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Maximum Marks</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={formData.maxMarks}
                    onChange={(e) => setFormData({ ...formData, maxMarks: Number(e.target.value) })}
                    className="w-full px-3 py-2 border rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Due Date</label>
                  <input
                    type="date"
                    required
                    value={formData.dueDate}
                    onChange={(e) => setFormData({ ...formData, dueDate: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 border rounded-xl font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold shadow-xs"
                >
                  Publish Assignment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Submissions Roster */}
      {showSubmissionsModal && activeAssignment && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden animate-fade-in">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{activeAssignment.title}</h3>
                <p className="text-xs text-slate-500">Student submissions ledger (Click status to toggle Submitted / Not Submitted)</p>
              </div>
              <button onClick={() => setShowSubmissionsModal(false)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1">
              <table className="erp-table text-xs">
                <thead>
                  <tr>
                    <th>Roll Number</th>
                    <th>Student Name</th>
                    <th>Status</th>
                    <th>Marks</th>
                  </tr>
                </thead>
                <tbody>
                  {submissions.map((sub) => {
                    const isDone = sub.status === 'SUBMITTED' || sub.status === 'EVALUATED';
                    return (
                      <tr key={sub.student_id}>
                        <td className="font-mono font-bold text-slate-800">{sub.roll_number}</td>
                        <td className="font-semibold text-slate-900">{sub.full_name}</td>
                        <td>
                          <button
                            type="button"
                            onClick={() => toggleSubmissionStatus(sub.student_id, sub.status)}
                            className="cursor-pointer"
                          >
                            {isDone ? (
                              <span className="badge-cleared">Submitted</span>
                            ) : (
                              <span className="badge-extra">Not Submitted</span>
                            )}
                          </button>
                        </td>
                        <td className="font-mono text-slate-700 font-semibold">{isDone ? `${sub.marks || 8.5}/10` : '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end">
              <button
                onClick={() => setShowSubmissionsModal(false)}
                className="px-5 py-2 bg-slate-800 text-white rounded-xl text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

export default ProfessorAssignments;
