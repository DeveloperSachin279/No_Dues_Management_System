import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Send, Users, CheckCircle2, XCircle, AlertTriangle, Eye,
  Search, RefreshCw, Download, History, ChevronDown,
  Filter, Clock, Shield, Info, X, Check, ArrowRight,
  BookOpen, BarChart3
} from 'lucide-react';
import api from '../../api/client';

// ─── Status Badge ──────────────────────────────────────────────────────────────
const EligibilityBadge: React.FC<{ status: string }> = ({ status }) => {
  if (status === 'ELIGIBLE') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-200">
        <Check className="w-2.5 h-2.5" /> ELIGIBLE
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-200">
      <XCircle className="w-2.5 h-2.5" /> NOT ELIGIBLE
    </span>
  );
};

const ForwardBadge: React.FC<{ status: string }> = ({ status }) => {
  if (status === 'FORWARDED') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-700 border border-blue-200">
        <Send className="w-2.5 h-2.5" /> FORWARDED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700 border border-amber-200">
      <Clock className="w-2.5 h-2.5" /> PENDING
    </span>
  );
};

// ─── Donut Progress ────────────────────────────────────────────────────────────
const DonutChart: React.FC<{ forwarded: number; total: number }> = ({ forwarded, total }) => {
  const pct = total > 0 ? Math.round((forwarded / total) * 100) : 0;
  const r = 44;
  const circ = 2 * Math.PI * r;
  const dash = (pct / 100) * circ;

  return (
    <div className="relative flex items-center justify-center w-28 h-28">
      <svg className="w-28 h-28 -rotate-90" viewBox="0 0 100 100">
        <circle cx="50" cy="50" r={r} fill="none" stroke="#e2e8f0" strokeWidth="10" />
        <circle
          cx="50" cy="50" r={r}
          fill="none"
          stroke={pct >= 100 ? '#10b981' : pct >= 50 ? '#3b82f6' : '#f59e0b'}
          strokeWidth="10"
          strokeDasharray={`${dash} ${circ}`}
          strokeLinecap="round"
          style={{ transition: 'stroke-dasharray 0.5s ease' }}
        />
      </svg>
      <div className="absolute text-center">
        <div className="text-xl font-black text-slate-800">{pct}%</div>
        <div className="text-[9px] font-semibold text-slate-400">Forwarded</div>
      </div>
    </div>
  );
};

// ─── Student Detail Modal ──────────────────────────────────────────────────────
const StudentDetailModal: React.FC<{
  student: any;
  criteria: any;
  onClose: () => void;
  onForward: (id: number) => void;
}> = ({ student, criteria, onClose, onForward }) => {
  if (!student) return null;
  const isEligible = student.eligibilityStatus === 'ELIGIBLE';

  const criteriaRows = [
    {
      label: 'Attendance',
      actual: `${student.attendancePct}%`,
      required: `${criteria?.min_attendance_pct || 75}%`,
      met: student.attendancePct >= (criteria?.min_attendance_pct || 75),
      color: 'blue',
    },
    {
      label: 'MST Marks',
      actual: `${student.mstMarks}/${student.mstMaxMarks || 25}`,
      required: `${criteria?.min_mst_marks || 15}/${student.mstMaxMarks || 25}`,
      met: student.mstMarks >= (criteria?.min_mst_marks || 15),
      color: 'purple',
    },
    {
      label: 'Assignments',
      actual: `${student.assignmentsCompleted}/${student.totalAssignments || student.assignmentsRequired}`,
      required: `${student.assignmentsRequired || 0} required`,
      met: student.assignmentsCompleted >= (student.assignmentsRequired || 0),
      color: 'orange',
    },
  ];

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center font-bold text-sm">
              {student.studentName?.charAt(0) || 'S'}
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">{student.studentName}</h3>
              <p className="text-[11px] text-slate-400 font-mono">{student.rollNumber}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <EligibilityBadge status={student.eligibilityStatus} />
            <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg transition-colors">
              <X className="w-4 h-4 text-slate-500" />
            </button>
          </div>
        </div>

        {/* Eligibility Criteria */}
        <div className="p-5 space-y-3">
          <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Eligibility Summary</h4>
          {criteriaRows.map(row => (
            <div key={row.label} className={`flex items-center justify-between p-3 rounded-xl border ${
              row.met ? 'bg-emerald-50/60 border-emerald-200' : 'bg-rose-50/60 border-rose-200'
            }`}>
              <div>
                <p className="text-xs font-bold text-slate-800">{row.label}</p>
                <p className="text-[10px] text-slate-500">Required: {row.required}</p>
              </div>
              <div className="text-right">
                <p className={`text-sm font-black ${row.met ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {row.actual}
                </p>
                {row.met
                  ? <span className="text-[10px] text-emerald-500 font-semibold">✓ Met</span>
                  : <span className="text-[10px] text-rose-500 font-semibold">✗ Not Met</span>
                }
              </div>
            </div>
          ))}

          {/* Failed criteria detail */}
          {!isEligible && student.failedCriteria?.length > 0 && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
              <p className="text-xs font-bold text-rose-700 mb-1">Failed Criteria:</p>
              {student.failedCriteria.map((f: any, i: number) => (
                <p key={i} className="text-[11px] text-rose-600">• {f.reason}</p>
              ))}
            </div>
          )}

          {/* Overall status */}
          <div className={`p-3 rounded-xl text-center ${
            isEligible ? 'bg-emerald-100 border border-emerald-200' : 'bg-rose-100 border border-rose-200'
          }`}>
            <p className={`text-sm font-black ${isEligible ? 'text-emerald-700' : 'text-rose-700'}`}>
              {isEligible ? '✓ ELIGIBLE — READY TO FORWARD' : '✗ NOT ELIGIBLE — FORWARD BLOCKED'}
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-4 border-t border-slate-100 bg-slate-50">
          <button onClick={onClose} className="px-4 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-300 rounded-xl hover:bg-slate-100 transition-colors">
            Close
          </button>
          {isEligible && student.forwardStatus !== 'FORWARDED' && (
            <button
              onClick={() => { onForward(student.studentId); onClose(); }}
              className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl flex items-center gap-1.5 shadow-sm transition-colors"
            >
              <Send className="w-3.5 h-3.5" /> Mark as Forward
            </button>
          )}
          {student.forwardStatus === 'FORWARDED' && (
            <span className="px-4 py-2 text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl flex items-center gap-1.5">
              <Send className="w-3.5 h-3.5" /> Already Forwarded
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

// ─── Confirm Forward Modal ─────────────────────────────────────────────────────
const ConfirmForwardModal: React.FC<{
  subject: any;
  section: any;
  eligibleCount: number;
  notEligibleCount: number;
  onConfirm: () => void;
  onCancel: () => void;
  loading: boolean;
}> = ({ subject, section, eligibleCount, notEligibleCount, onConfirm, onCancel, loading }) => (
  <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
    <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full border border-slate-200">
      <div className="p-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-11 h-11 rounded-xl bg-blue-100 flex items-center justify-center">
            <Send className="w-5 h-5 text-blue-600" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Confirm Forward to HOD</h3>
            <p className="text-xs text-slate-500">Review before submitting</p>
          </div>
        </div>

        <div className="space-y-2 mb-5">
          {[
            { label: 'Subject', value: `${subject?.name} (${subject?.code})` },
            { label: 'Section', value: section?.name },
          ].map(r => (
            <div key={r.label} className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-xs text-slate-500 font-medium">{r.label}</span>
              <span className="text-xs font-bold text-slate-800">{r.value}</span>
            </div>
          ))}
          <div className="flex items-center justify-between py-2 border-b border-slate-100">
            <span className="text-xs text-slate-500 font-medium">Forwarding</span>
            <span className="text-xs font-black text-emerald-700">{eligibleCount} Eligible Students</span>
          </div>
          <div className="flex items-center justify-between py-2">
            <span className="text-xs text-slate-500 font-medium">Remaining Pending</span>
            <span className="text-xs font-black text-rose-600">{notEligibleCount} Students</span>
          </div>
        </div>

        <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl mb-5">
          <p className="text-[11px] text-blue-700 font-medium">
            ✓ Only eligible students will be forwarded. Not-eligible students remain pending and can be forwarded after they meet the criteria.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button onClick={onCancel} className="flex-1 py-2.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors">
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={loading || eligibleCount === 0}
            className="flex-1 py-2.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-xl flex items-center justify-center gap-1.5 shadow-sm transition-colors"
          >
            {loading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            {loading ? 'Forwarding...' : `Confirm Forward (${eligibleCount})`}
          </button>
        </div>
      </div>
    </div>
  </div>
);

// ─── History Modal ─────────────────────────────────────────────────────────────
const HistoryModal: React.FC<{ history: any[]; onClose: () => void }> = ({ history, onClose }) => (
  <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
    <div className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full border border-slate-200 flex flex-col max-h-[80vh]">
      <div className="flex items-center justify-between p-5 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-blue-600" />
          <h3 className="text-sm font-bold text-slate-900">Forward NoDues History</h3>
        </div>
        <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg transition-colors">
          <X className="w-4 h-4 text-slate-500" />
        </button>
      </div>
      <div className="overflow-y-auto flex-1">
        {history.length === 0 ? (
          <div className="flex items-center justify-center h-40 text-xs text-slate-400">No history available.</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
              <tr>
                {['Date', 'Subject', 'Section', 'Total', 'Forwarded', 'Pending', 'By', 'Status'].map(h => (
                  <th key={h} className="px-4 py-3 text-left text-[10px] font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.map((row, i) => (
                <tr key={i} className="hover:bg-slate-50 transition-colors">
                  <td className="px-4 py-3 text-slate-600 font-mono">
                    {row.forwarded_at ? new Date(row.forwarded_at).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' }) : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-bold text-slate-800">{row.subject_name}</span>
                    <span className="ml-1 text-[10px] text-slate-400 font-mono">({row.subject_code})</span>
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-700">Sec {row.section_name}</td>
                  <td className="px-4 py-3 font-bold text-slate-700">{row.total_count}</td>
                  <td className="px-4 py-3 font-bold text-emerald-600">{row.forwarded_count}</td>
                  <td className="px-4 py-3 font-bold text-rose-500">{row.pending_count}</td>
                  <td className="px-4 py-3 text-slate-600">{row.forwarded_by_name || '—'}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      row.status === 'FORWARDED' ? 'bg-emerald-100 text-emerald-700'
                      : row.status === 'PARTIALLY_FORWARDED' ? 'bg-amber-100 text-amber-700'
                      : 'bg-slate-100 text-slate-600'
                    }`}>
                      {row.status?.replace(/_/g, ' ')}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  </div>
);

// ─── Main Component ────────────────────────────────────────────────────────────
export const ProfessorForwardNoDues: React.FC = () => {
  const [subjects, setSubjects] = useState<any[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState<number>(0);
  const [selectedSectionId, setSelectedSectionId] = useState<number>(0);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'eligible' | 'not-eligible' | 'forwarded' | 'pending'>('all');
  const [showConfirm, setShowConfirm] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<any[]>([]);
  const [detailStudent, setDetailStudent] = useState<any>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Load assigned subjects
  useEffect(() => {
    api.professor.getMySubjects()
      .then(list => {
        setSubjects(list || []);
        if (list?.length > 0) {
          setSelectedSubjectId(list[0].subject_id);
          setSelectedSectionId(list[0].section_id);
        }
      })
      .catch(console.error);
  }, []);

  // Load data when subject/section changes
  const loadData = useCallback(() => {
    if (!selectedSubjectId || !selectedSectionId) return;
    setLoading(true);
    api.professor.getForwardNoDuesStudents(selectedSubjectId, selectedSectionId)
      .then(setData)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [selectedSubjectId, selectedSectionId]);

  useEffect(() => { loadData(); }, [loadData]);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  };

  // Filter students
  const filteredStudents = useMemo(() => {
    if (!data?.students) return [];
    return data.students.filter((s: any) => {
      const matchSearch = !search ||
        s.studentName.toLowerCase().includes(search.toLowerCase()) ||
        s.rollNumber.toLowerCase().includes(search.toLowerCase());
      const matchFilter =
        filterStatus === 'all' ? true :
        filterStatus === 'eligible' ? s.eligibilityStatus === 'ELIGIBLE' :
        filterStatus === 'not-eligible' ? s.eligibilityStatus === 'NOT_ELIGIBLE' :
        filterStatus === 'forwarded' ? s.forwardStatus === 'FORWARDED' :
        s.forwardStatus === 'PENDING';
      return matchSearch && matchFilter;
    });
  }, [data, search, filterStatus]);

  // Select all eligible
  const handleSelectAllEligible = () => {
    const eligibleIds = filteredStudents
      .filter((s: any) => s.eligibilityStatus === 'ELIGIBLE')
      .map((s: any) => s.studentId);
    setSelectedIds(new Set(eligibleIds));
  };

  const handleRowSelect = (studentId: number, eligible: boolean) => {
    if (!eligible) return; // Cannot select ineligible students
    const next = new Set(selectedIds);
    if (next.has(studentId)) next.delete(studentId);
    else next.add(studentId);
    setSelectedIds(next);
  };

  // Sync pending
  const handleSync = async () => {
    if (!selectedSubjectId || !selectedSectionId) return;
    setSyncing(true);
    try {
      await api.professor.syncPendingForwardNoDues(selectedSubjectId, selectedSectionId);
      await loadData();
      showToast('success', 'Eligibility synced successfully.');
    } catch {
      showToast('error', 'Failed to sync.');
    } finally {
      setSyncing(false);
    }
  };

  // Submit forward
  const handleForwardSubmit = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) { setShowConfirm(false); return; }
    setSubmitting(true);
    try {
      const result = await api.professor.submitForwardNoDues({
        subjectId: selectedSubjectId,
        sectionId: selectedSectionId,
        studentIds: ids,
      });
      showToast('success', `${result.forwardedCount} student(s) forwarded to HOD.`);
      setSelectedIds(new Set());
      await loadData();
    } catch (err: any) {
      showToast('error', err.message || 'Forward failed.');
    } finally {
      setSubmitting(false);
      setShowConfirm(false);
    }
  };

  // Forward single student
  const handleForwardSingle = async (studentId: number) => {
    setSubmitting(true);
    try {
      const result = await api.professor.submitForwardNoDues({
        subjectId: selectedSubjectId,
        sectionId: selectedSectionId,
        studentIds: [studentId],
      });
      showToast('success', `Student forwarded to HOD.`);
      await loadData();
    } catch (err: any) {
      showToast('error', err.message || 'Forward failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleViewHistory = async () => {
    try {
      const h = await api.professor.getForwardNoDuesHistory();
      setHistory(h || []);
      setShowHistory(true);
    } catch {
      showToast('error', 'Failed to load history.');
    }
  };

  const eligibleCount = data?.eligibleCount || 0;
  const notEligibleCount = data?.notEligibleCount || 0;
  const forwardedCount = data?.forwardedCount || 0;
  const totalStudents = data?.totalStudents || 0;
  const forwardPct = totalStudents > 0 ? Math.round((forwardedCount / totalStudents) * 100) : 0;

  const uniqueSections = useMemo(() => {
    const seen = new Set<string>();
    return subjects.filter(s => {
      const key = `${s.subject_id}-${s.section_id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [subjects]);

  const currentSubject = subjects.find(s => s.subject_id === selectedSubjectId && s.section_id === selectedSectionId);

  return (
    <div className="space-y-5">
      {/* Toast */}
      {toast && (
        <div className={`fixed top-6 right-6 z-[100] flex items-center gap-3 px-5 py-3 rounded-2xl shadow-xl text-sm font-semibold transition-all ${
          toast.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
        }`}>
          {toast.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
          {toast.message}
        </div>
      )}

      {/* Modals */}
      {showConfirm && (
        <ConfirmForwardModal
          subject={data?.subject}
          section={data?.section}
          eligibleCount={selectedIds.size}
          notEligibleCount={notEligibleCount}
          onConfirm={handleForwardSubmit}
          onCancel={() => setShowConfirm(false)}
          loading={submitting}
        />
      )}
      {showHistory && <HistoryModal history={history} onClose={() => setShowHistory(false)} />}
      {detailStudent && (
        <StudentDetailModal
          student={detailStudent}
          criteria={data?.criteria}
          onClose={() => setDetailStudent(null)}
          onForward={handleForwardSingle}
        />
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <div className="w-8 h-8 rounded-xl bg-blue-600 flex items-center justify-center">
              <Send className="w-4 h-4 text-white" />
            </div>
            <h2 className="text-xl font-black text-slate-900">Forward NoDues</h2>
          </div>
          <p className="text-xs text-slate-500 ml-10">
            Check eligibility and forward subject-wise NoDues status to HOD
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleViewHistory}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 shadow-xs transition-colors"
          >
            <History className="w-3.5 h-3.5" /> View History
          </button>
          <button
            onClick={handleSync}
            disabled={syncing}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 shadow-xs transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} /> Sync Eligibility
          </button>
          <button
            onClick={() => {
              if (selectedIds.size === 0) {
                handleSelectAllEligible();
                setTimeout(() => setShowConfirm(true), 100);
              } else {
                setShowConfirm(true);
              }
            }}
            disabled={eligibleCount === 0}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-xl shadow-sm transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
            Submit Forward to HOD ({eligibleCount} Eligible)
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Subject & Section</label>
            <select
              className="w-full px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-xl bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
              value={`${selectedSubjectId}-${selectedSectionId}`}
              onChange={e => {
                const [subId, secId] = e.target.value.split('-').map(Number);
                setSelectedSubjectId(subId);
                setSelectedSectionId(secId);
                setSelectedIds(new Set());
              }}
            >
              {uniqueSections.map(s => (
                <option key={`${s.subject_id}-${s.section_id}`} value={`${s.subject_id}-${s.section_id}`}>
                  {s.name} ({s.code}) — Sec {s.section_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Semester</label>
            <div className="px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-xl bg-slate-50">
              {currentSubject?.semester_name || 'Semester 3'}
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Academic Session</label>
            <div className="px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-xl bg-slate-50">
              {data?.subject?.academic_session || '2026-27'}
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Section</label>
            <div className="px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-xl bg-slate-50">
              Section {data?.section?.name || '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {[
          { label: 'Total Students', value: totalStudents, icon: Users, color: 'blue', sub: 'Enrolled' },
          { label: 'Eligible', value: eligibleCount, icon: CheckCircle2, color: 'emerald', sub: `${totalStudents > 0 ? Math.round(eligibleCount/totalStudents*100) : 0}%` },
          { label: 'Not Eligible', value: notEligibleCount, icon: XCircle, color: 'rose', sub: 'Criteria failed' },
          { label: 'Avg Attendance', value: `${data?.avgAttendance || 0}%`, icon: BarChart3, color: 'purple', sub: `Req: ${data?.criteria?.min_attendance_pct || 75}%` },
          { label: 'Avg MST', value: `${data?.avgMst || 0}/25`, icon: BookOpen, color: 'orange', sub: `Req: ${data?.criteria?.min_mst_marks || 15}/25` },
          { label: 'Assignments', value: `${data?.avgAssignments || 0}/${data?.totalAssignments || 0}`, icon: Send, color: 'indigo', sub: 'Avg completed' },
        ].map((card, i) => {
          const Icon = card.icon;
          const colorMap: Record<string, string> = {
            blue: 'bg-blue-50 text-blue-600 border-blue-100',
            emerald: 'bg-emerald-50 text-emerald-600 border-emerald-100',
            rose: 'bg-rose-50 text-rose-600 border-rose-100',
            purple: 'bg-purple-50 text-purple-600 border-purple-100',
            orange: 'bg-orange-50 text-orange-600 border-orange-100',
            indigo: 'bg-indigo-50 text-indigo-600 border-indigo-100',
          };
          return (
            <div key={i} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex items-start gap-3">
              <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${colorMap[card.color]}`}>
                <Icon className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-medium text-slate-400 uppercase tracking-wider truncate">{card.label}</p>
                <p className="text-lg font-black text-slate-800 leading-tight">{loading ? '—' : card.value}</p>
                <p className="text-[10px] text-slate-400 font-medium">{card.sub}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Main Content: Table + Summary Panel */}
      <div className="flex gap-5 items-start">
        {/* Student Table */}
        <div className="flex-1 min-w-0 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          {/* Table Controls */}
          <div className="flex flex-wrap items-center gap-3 p-4 border-b border-slate-100">
            <div className="relative flex-1 min-w-48">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search students..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
              />
            </div>
            <select
              className="px-3 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value as any)}
            >
              <option value="all">All Students</option>
              <option value="eligible">Eligible</option>
              <option value="not-eligible">Not Eligible</option>
              <option value="forwarded">Forwarded</option>
              <option value="pending">Pending</option>
            </select>
            <button
              onClick={handleSelectAllEligible}
              className="px-3 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100 transition-colors"
            >
              Select Eligible ({eligibleCount})
            </button>
            {selectedIds.size > 0 && (
              <button
                onClick={() => setShowConfirm(true)}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors"
              >
                <Send className="w-3.5 h-3.5" /> Forward ({selectedIds.size})
              </button>
            )}
          </div>

          {/* The scrollable table — NO PAGINATION */}
          <div className="overflow-y-auto" style={{ maxHeight: 'calc(100vh - 420px)' }}>
            {loading ? (
              <div className="flex items-center justify-center h-40">
                <RefreshCw className="w-5 h-5 text-blue-500 animate-spin" />
                <span className="ml-2 text-xs text-slate-400">Loading students...</span>
              </div>
            ) : filteredStudents.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-40 text-slate-400">
                <Users className="w-8 h-8 mb-2 opacity-40" />
                <p className="text-xs font-medium">No students found</p>
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                  <tr>
                    <th className="w-10 px-3 py-3">
                      <input
                        type="checkbox"
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        checked={selectedIds.size === eligibleCount && eligibleCount > 0}
                        onChange={e => {
                          if (e.target.checked) handleSelectAllEligible();
                          else setSelectedIds(new Set());
                        }}
                      />
                    </th>
                    {['Roll No', 'Student Name', 'Attendance%', 'MST Marks', 'Assignments', 'Eligibility', 'Forward NoDues', 'Remarks', 'Actions'].map(h => (
                      <th key={h} className="px-3 py-3 text-left text-[10px] font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStudents.map((st: any) => {
                    const isEligible = st.eligibilityStatus === 'ELIGIBLE';
                    const isSelected = selectedIds.has(st.studentId);
                    const isForwarded = st.forwardStatus === 'FORWARDED';

                    return (
                      <tr
                        key={st.studentId}
                        className={`transition-colors ${
                          isSelected ? 'bg-blue-50/60' :
                          isForwarded ? 'bg-emerald-50/30' :
                          !isEligible ? 'bg-rose-50/20' :
                          'hover:bg-slate-50/60'
                        }`}
                      >
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
                            checked={isSelected}
                            disabled={!isEligible}
                            onChange={() => handleRowSelect(st.studentId, isEligible)}
                            title={!isEligible ? 'Student is not eligible for forwarding' : ''}
                          />
                        </td>
                        <td className="px-3 py-3 font-mono font-bold text-slate-700">{st.rollNumber}</td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-slate-600 to-slate-700 text-white flex items-center justify-center text-[10px] font-bold shrink-0">
                              {st.studentName?.charAt(0)}
                            </div>
                            <span className="font-semibold text-slate-800 truncate max-w-32">{st.studentName}</span>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <span className={`font-bold ${st.attendancePct >= (data?.criteria?.min_attendance_pct || 75) ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {st.attendancePct}%
                          </span>
                          <p className="text-[9px] text-slate-400">Req: {data?.criteria?.min_attendance_pct || 75}%</p>
                        </td>
                        <td className="px-3 py-3">
                          <span className={`font-bold ${st.mstMarks >= (data?.criteria?.min_mst_marks || 15) ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {st.mstMarks}/{st.mstMaxMarks}
                          </span>
                          <p className="text-[9px] text-slate-400">Req: {data?.criteria?.min_mst_marks || 15}</p>
                        </td>
                        <td className="px-3 py-3">
                          <span className={`font-bold ${st.assignmentsCompleted >= st.assignmentsRequired ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {st.assignmentsCompleted}/{st.totalAssignments || st.assignmentsRequired}
                          </span>
                        </td>
                        <td className="px-3 py-3"><EligibilityBadge status={st.eligibilityStatus} /></td>
                        <td className="px-3 py-3"><ForwardBadge status={st.forwardStatus} /></td>
                        <td className="px-3 py-3 max-w-36">
                          <p className="text-[10px] text-slate-500 truncate" title={st.remarks}>{st.remarks || '—'}</p>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => setDetailStudent(st)}
                              className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                              title="View Details"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {isEligible && !isForwarded && (
                              <button
                                onClick={() => handleForwardSingle(st.studentId)}
                                className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
                                title="Forward this student"
                              >
                                <Send className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Table Footer */}
          <div className="flex items-center justify-between px-4 py-3 border-t border-slate-100 bg-slate-50/60">
            <p className="text-[11px] text-slate-500">
              Showing {filteredStudents.length} of {totalStudents} students •&nbsp;
              <span className="text-emerald-600 font-semibold">{eligibleCount} Eligible</span> •&nbsp;
              <span className="text-rose-500 font-semibold">{notEligibleCount} Not Eligible</span>
            </p>
            {selectedIds.size > 0 && (
              <p className="text-[11px] font-semibold text-blue-600">{selectedIds.size} selected</p>
            )}
          </div>
        </div>

        {/* Right Summary Panel */}
        <div className="w-64 shrink-0 space-y-4">
          {/* Donut */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
            <h4 className="text-xs font-bold text-slate-700">Subject Forward Summary</h4>
            <div className="flex justify-center">
              <DonutChart forwarded={forwardedCount} total={totalStudents} />
            </div>
            <div className="space-y-1.5 text-xs">
              {[
                { label: 'Forwarded', value: forwardedCount, color: 'text-emerald-600', dot: 'bg-emerald-500' },
                { label: 'Pending', value: totalStudents - forwardedCount, color: 'text-rose-500', dot: 'bg-rose-500' },
                { label: 'Total', value: totalStudents, color: 'text-slate-700', dot: 'bg-slate-400' },
              ].map(r => (
                <div key={r.label} className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <div className={`w-2 h-2 rounded-full ${r.dot}`} />
                    <span className="text-slate-500">{r.label}</span>
                  </div>
                  <span className={`font-black ${r.color}`}>{r.value}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Eligibility Breakdown */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
            <h4 className="text-xs font-bold text-slate-700">Eligibility Breakdown</h4>
            {[
              { label: 'Attendance', value: data?.avgAttendance || 0, max: 100, suffix: '%', color: 'bg-blue-500' },
              { label: 'MST Marks', value: data?.avgMst || 0, max: 25, suffix: '/25', color: 'bg-purple-500' },
              { label: 'Assignments', value: data?.avgAssignments || 0, max: data?.totalAssignments || 8, suffix: '', color: 'bg-emerald-500' },
            ].map(b => (
              <div key={b.label} className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold text-slate-500">{b.label}</span>
                  <span className="text-[10px] font-black text-slate-700">{b.value}{b.suffix}</span>
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full ${b.color} rounded-full transition-all`}
                    style={{ width: `${Math.min(100, (b.value / b.max) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Quick Actions */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-2">
            <h4 className="text-xs font-bold text-slate-700 mb-3">Quick Actions</h4>
            <button
              onClick={() => { handleSelectAllEligible(); setShowConfirm(true); }}
              disabled={eligibleCount === 0}
              className="w-full flex items-center gap-2 px-3 py-2.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-xl transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              Forward to HOD
            </button>
            <button
              onClick={handleViewHistory}
              className="w-full flex items-center gap-2 px-3 py-2.5 text-xs font-semibold text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors"
            >
              <History className="w-3.5 h-3.5" />
              View History
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ProfessorForwardNoDues;
