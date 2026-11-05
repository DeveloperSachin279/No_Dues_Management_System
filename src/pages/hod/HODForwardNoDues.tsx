import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Send, Users, CheckCircle2, XCircle, AlertTriangle, Eye,
  Search, RefreshCw, Download, History, Clock, X, Check,
  BookOpen, BarChart3, BellRing, ArrowRight, Shield,
  ChevronRight, TrendingUp, Filter
} from 'lucide-react';
import api from '../../api/client';

// ─── Status Badge Helpers ──────────────────────────────────────────────────────
const SubjectStatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const map: Record<string, string> = {
    FORWARDED: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    PARTIALLY_FORWARDED: 'bg-amber-100 text-amber-700 border-amber-200',
    NOT_FORWARDED: 'bg-rose-100 text-rose-700 border-rose-200',
  };
  const labels: Record<string, string> = {
    FORWARDED: '✓ Forwarded',
    PARTIALLY_FORWARDED: '⚠ Partially Forwarded',
    NOT_FORWARDED: '✕ Not Forwarded',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${map[status] || 'bg-slate-100 text-slate-600 border-slate-200'}`}>
      {labels[status] || status}
    </span>
  );
};

const StudentStatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const map: Record<string, { cls: string; label: string }> = {
    READY_FOR_FINAL: { cls: 'bg-emerald-100 text-emerald-700 border-emerald-200', label: '✓ Ready for Final' },
    PENDING: { cls: 'bg-amber-100 text-amber-700 border-amber-200', label: '⏳ Pending' },
    FINALIZED: { cls: 'bg-blue-100 text-blue-700 border-blue-200', label: '🏆 Finalized' },
  };
  const conf = map[status] || { cls: 'bg-slate-100 text-slate-500 border-slate-200', label: status };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${conf.cls}`}>
      {conf.label}
    </span>
  );
};

// ─── Mini Progress Bar ────────────────────────────────────────────────────────
const MiniBar: React.FC<{ value: number; max: number; color: string }> = ({ value, max, color }) => {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-1.5 w-24 bg-slate-100 rounded-full overflow-hidden">
      <div className={`h-full ${color} rounded-full`} style={{ width: `${pct}%` }} />
    </div>
  );
};

// ─── Subject Detail Modal ─────────────────────────────────────────────────────
const SubjectDetailModal: React.FC<{
  subjectInfo: any;
  onClose: () => void;
  onSendReminder: (info: any) => void;
}> = ({ subjectInfo, onClose, onSendReminder }) => {
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.hod.getForwardNoDuesSubjectDetail(subjectInfo.subjectId, subjectInfo.sectionId)
      .then(setDetail)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [subjectInfo]);

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl border border-slate-200 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white shrink-0">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="px-2 py-0.5 rounded-lg bg-blue-100 text-blue-700 font-mono font-bold text-xs">{subjectInfo.subjectCode}</span>
              <h3 className="text-sm font-black text-slate-900">{subjectInfo.subjectName}</h3>
              <SubjectStatusBadge status={subjectInfo.subjectStatus} />
            </div>
            <p className="text-xs text-slate-500">
              Section {subjectInfo.sectionName} • Prof. {subjectInfo.professorName} • {subjectInfo.forwardedCount}/{subjectInfo.totalStudents} Forwarded
            </p>
          </div>
          <div className="flex items-center gap-2">
            {subjectInfo.subjectStatus !== 'FORWARDED' && (
              <button
                onClick={() => onSendReminder(subjectInfo)}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl hover:bg-amber-100 transition-colors"
              >
                <BellRing className="w-3.5 h-3.5" /> Send Reminder
              </button>
            )}
            <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg transition-colors">
              <X className="w-4 h-4 text-slate-500" />
            </button>
          </div>
        </div>

        {/* Stats row */}
        {detail && !loading && (
          <div className="grid grid-cols-4 gap-3 p-4 border-b border-slate-100 shrink-0">
            {[
              { label: 'Total Students', value: detail.totalStudents, color: 'text-slate-800' },
              { label: 'Forwarded', value: detail.forwardedCount, color: 'text-emerald-600' },
              { label: 'Pending', value: detail.pendingCount, color: 'text-rose-600' },
              { label: 'Eligible', value: detail.eligibleCount, color: 'text-blue-600' },
            ].map(s => (
              <div key={s.label} className="text-center">
                <p className={`text-2xl font-black ${s.color}`}>{s.value}</p>
                <p className="text-[10px] text-slate-400 font-semibold uppercase">{s.label}</p>
              </div>
            ))}
          </div>
        )}

        {/* Student Table */}
        <div className="overflow-y-auto flex-1">
          {loading ? (
            <div className="flex items-center justify-center h-40">
              <RefreshCw className="w-5 h-5 text-blue-500 animate-spin" />
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                <tr>
                  {['Roll No', 'Student Name', 'Attendance', 'MST', 'Assignments', 'Eligibility', 'Forward Status', 'Remark'].map(h => (
                    <th key={h} className="px-4 py-3 text-left text-[10px] font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {detail?.students?.map((st: any) => (
                  <tr key={st.studentId} className={`hover:bg-slate-50 transition-colors ${st.forwardStatus === 'FORWARDED' ? 'bg-emerald-50/20' : st.eligibilityStatus === 'NOT_ELIGIBLE' ? 'bg-rose-50/20' : ''}`}>
                    <td className="px-4 py-3 font-mono font-bold text-slate-700">{st.rollNumber}</td>
                    <td className="px-4 py-3 font-semibold text-slate-800">{st.studentName}</td>
                    <td className="px-4 py-3">
                      <span className={`font-bold ${st.attendancePct >= (detail.criteria?.min_attendance_pct || 75) ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {st.attendancePct}%
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`font-bold ${st.mstMarks >= (detail.criteria?.min_mst_marks || 15) ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {st.mstMarks}/{st.mstMaxMarks}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-bold text-slate-700">{st.assignmentsCompleted}/{st.assignmentsRequired}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        st.eligibilityStatus === 'ELIGIBLE' ? 'bg-emerald-100 text-emerald-700 border-emerald-200' : 'bg-rose-100 text-rose-700 border-rose-200'
                      }`}>
                        {st.eligibilityStatus === 'ELIGIBLE' ? '✓ Eligible' : '✗ Not Eligible'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        st.forwardStatus === 'FORWARDED' ? 'bg-blue-100 text-blue-700 border-blue-200' : 'bg-amber-100 text-amber-700 border-amber-200'
                      }`}>
                        {st.forwardStatus === 'FORWARDED' ? '→ Forwarded' : '⏳ Pending'}
                      </span>
                    </td>
                    <td className="px-4 py-3 max-w-40">
                      <p className="text-[10px] text-slate-500 truncate" title={st.remarks || st.failedCriteria?.map((f: any) => f.reason).join('; ')}>
                        {st.remarks || (st.failedCriteria?.length > 0 ? st.failedCriteria.map((f: any) => f.reason).join(', ') : 'All criteria met')}
                      </p>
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
};

// ─── Finalize Confirm Modal ───────────────────────────────────────────────────
const FinalizeModal: React.FC<{
  studentIds: number[];
  allStudents: any[];
  onConfirm: () => void;
  onCancel: () => void;
  loading: boolean;
}> = ({ studentIds, allStudents, onConfirm, onCancel, loading }) => {
  const students = allStudents.filter(s => studentIds.includes(s.studentId));
  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full border border-slate-200">
        <div className="p-6">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-11 h-11 rounded-xl bg-emerald-100 flex items-center justify-center">
              <Shield className="w-5 h-5 text-emerald-600" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Finalize NoDues</h3>
              <p className="text-xs text-slate-500">HOD Final Approval</p>
            </div>
          </div>

          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 mb-4">
            <p className="text-xs text-emerald-700 font-semibold">
              {studentIds.length} student(s) will receive Final NoDues clearance.
            </p>
          </div>

          <div className="space-y-1 max-h-40 overflow-y-auto mb-5">
            {students.slice(0, 10).map(s => (
              <div key={s.studentId} className="flex items-center gap-2 text-xs text-slate-700 py-1 border-b border-slate-50">
                <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="font-mono text-slate-500">{s.rollNumber}</span>
                <span className="font-semibold">{s.studentName}</span>
                <span className="ml-auto text-emerald-600 font-bold text-[10px]">{s.forwardedCount}/{s.totalEnrolled}</span>
              </div>
            ))}
            {students.length > 10 && (
              <p className="text-[10px] text-slate-400 text-center py-2">…and {students.length - 10} more</p>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button onClick={onCancel} className="flex-1 py-2.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors">
              Cancel
            </button>
            <button
              onClick={onConfirm}
              disabled={loading}
              className="flex-1 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 rounded-xl flex items-center justify-center gap-1.5 shadow-sm transition-colors"
            >
              {loading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Shield className="w-3.5 h-3.5" />}
              {loading ? 'Finalizing...' : 'Confirm Final NoDues'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ─── HOD Forward NoDues Main ──────────────────────────────────────────────────
export const HODForwardNoDues: React.FC = () => {
  const [overview, setOverview] = useState<any>(null);
  const [matrix, setMatrix] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'section' | 'student'>('section');
  const [filterSection, setFilterSection] = useState<string>('');
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [selectedSubject, setSelectedSubject] = useState<any>(null);
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<number>>(new Set());
  const [showFinalize, setShowFinalize] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [sections, setSections] = useState<any[]>([]);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  };

  const loadOverview = useCallback(() => {
    setLoading(true);
    const params: any = {};
    if (filterSection) params.sectionId = filterSection;
    api.hod.getForwardNoDuesSubjects(params)
      .then(d => {
        setOverview(d);
        if (d?.sections) setSections(d.sections);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [filterSection]);

  const loadMatrix = useCallback(() => {
    setMatrixLoading(true);
    const params: any = {};
    if (filterSection) params.sectionId = filterSection;
    if (search) params.search = search;
    api.hod.getForwardNoDuesStudentMatrix(params)
      .then(setMatrix)
      .catch(console.error)
      .finally(() => setMatrixLoading(false));
  }, [filterSection, search]);

  useEffect(() => { loadOverview(); }, [loadOverview]);
  useEffect(() => { if (activeTab === 'student') loadMatrix(); }, [activeTab, loadMatrix]);

  const handleSendReminder = async (subjectInfo: any) => {
    try {
      await api.hod.sendForwardingReminder({
        professorUserId: subjectInfo.professorUserId,
        subjectName: subjectInfo.subjectName,
        subjectCode: subjectInfo.subjectCode,
        sectionName: subjectInfo.sectionName,
      });
      showToast('success', `Reminder sent to Prof. ${subjectInfo.professorName}`);
    } catch {
      showToast('error', 'Failed to send reminder.');
    }
  };

  const handleFinalize = async () => {
    const ids = Array.from(selectedStudentIds);
    setFinalizing(true);
    try {
      const result = await api.hod.finalizeNoDues({ studentIds: ids });
      showToast('success', `${result.finalizedCount} student(s) finalized.`);
      setSelectedStudentIds(new Set());
      setShowFinalize(false);
      loadMatrix();
      loadOverview();
    } catch (err: any) {
      showToast('error', err.message || 'Finalization failed.');
    } finally {
      setFinalizing(false);
    }
  };

  const filteredSubjects = useMemo(() => {
    if (!overview?.subjects) return [];
    return overview.subjects.filter((s: any) => {
      const matchSection = !filterSection || String(s.sectionId) === String(filterSection);
      const matchStatus = filterStatus === 'all' || s.subjectStatus === filterStatus;
      return matchSection && matchStatus;
    });
  }, [overview, filterSection, filterStatus]);

  const filteredStudents = useMemo(() => {
    if (!matrix?.students) return [];
    return matrix.students.filter((s: any) => {
      const matchSearch = !search ||
        s.studentName.toLowerCase().includes(search.toLowerCase()) ||
        s.rollNumber.toLowerCase().includes(search.toLowerCase());
      const matchStatus =
        filterStatus === 'all' ? true :
        filterStatus === 'READY_FOR_FINAL' ? s.overallStatus === 'READY_FOR_FINAL' :
        filterStatus === 'PENDING' ? s.overallStatus === 'PENDING' :
        filterStatus === 'FINALIZED' ? s.hodFinalStatus === 'FINALIZED' : true;
      return matchSearch && matchStatus;
    });
  }, [matrix, search, filterStatus]);

  const readyForFinalCount = filteredStudents.filter((s: any) => s.overallStatus === 'READY_FOR_FINAL').length;

  const totalSubjects = overview?.totalSubjects || 0;
  const fullyForwarded = overview?.fullyForwarded || 0;
  const partiallyForwarded = overview?.partiallyForwarded || 0;
  const notForwarded = overview?.notForwarded || 0;

  const uniqueSectionsList = useMemo(() => {
    if (!overview?.sections) return [];
    return overview.sections;
  }, [overview]);

  return (
    <div className="space-y-5">
      {/* Toast */}
      {toast && (
        <div className={`fixed top-6 right-6 z-[100] flex items-center gap-3 px-5 py-3 rounded-2xl shadow-xl text-sm font-semibold ${
          toast.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
        }`}>
          {toast.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
          {toast.message}
        </div>
      )}

      {/* Subject Detail Modal */}
      {selectedSubject && (
        <SubjectDetailModal
          subjectInfo={selectedSubject}
          onClose={() => setSelectedSubject(null)}
          onSendReminder={handleSendReminder}
        />
      )}

      {/* Finalize Modal */}
      {showFinalize && (
        <FinalizeModal
          studentIds={Array.from(selectedStudentIds)}
          allStudents={filteredStudents}
          onConfirm={handleFinalize}
          onCancel={() => setShowFinalize(false)}
          loading={finalizing}
        />
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <div className="w-8 h-8 rounded-xl bg-indigo-600 flex items-center justify-center">
              <Shield className="w-4 h-4 text-white" />
            </div>
            <h2 className="text-xl font-black text-slate-900">Forward NoDues</h2>
          </div>
          <p className="text-xs text-slate-500 ml-10">
            Review subject-wise forwarding status and finalize student NoDues
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => { loadOverview(); if (activeTab === 'student') loadMatrix(); }}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 shadow-xs transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          {activeTab === 'student' && selectedStudentIds.size > 0 && (
            <button
              onClick={() => setShowFinalize(true)}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-sm transition-colors"
            >
              <Shield className="w-3.5 h-3.5" />
              Finalize NoDues ({selectedStudentIds.size})
            </button>
          )}
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          { label: 'Total Subjects', value: totalSubjects, icon: BookOpen, color: 'blue', bg: 'bg-blue-50', text: 'text-blue-600' },
          { label: 'Fully Forwarded', value: fullyForwarded, icon: CheckCircle2, color: 'emerald', bg: 'bg-emerald-50', text: 'text-emerald-600' },
          { label: 'Partially Forwarded', value: partiallyForwarded, icon: AlertTriangle, color: 'amber', bg: 'bg-amber-50', text: 'text-amber-600' },
          { label: 'Not Forwarded', value: notForwarded, icon: XCircle, color: 'rose', bg: 'bg-rose-50', text: 'text-rose-600' },
          {
            label: 'Overall Status',
            value: `${fullyForwarded}/${totalSubjects}`,
            icon: TrendingUp,
            color: overview?.overallStatus === 'COMPLETE' ? 'emerald' : 'amber',
            bg: overview?.overallStatus === 'COMPLETE' ? 'bg-emerald-50' : 'bg-amber-50',
            text: overview?.overallStatus === 'COMPLETE' ? 'text-emerald-600' : 'text-amber-600',
            sub: overview?.overallStatus || 'PENDING'
          },
        ].map((card, i) => {
          const Icon = card.icon;
          return (
            <div key={i} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex items-start gap-3">
              <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${card.bg}`}>
                <Icon className={`w-4 h-4 ${card.text}`} />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-medium text-slate-400 uppercase tracking-wider truncate">{card.label}</p>
                <p className={`text-xl font-black leading-tight ${card.text}`}>{loading ? '—' : card.value}</p>
                {(card as any).sub && (
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                    (card as any).sub === 'COMPLETE' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                  }`}>{(card as any).sub}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-48">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search students, professors, subjects..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
            />
          </div>
          <select
            className="px-3 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
            value={filterSection}
            onChange={e => setFilterSection(e.target.value)}
          >
            <option value="">All Sections</option>
            {uniqueSectionsList.map((s: any) => (
              <option key={s.sectionId} value={String(s.sectionId)}>Section {s.sectionName}</option>
            ))}
          </select>
          <select
            className="px-3 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
          >
            <option value="all">All Statuses</option>
            <option value="FORWARDED">Forwarded</option>
            <option value="PARTIALLY_FORWARDED">Partially Forwarded</option>
            <option value="NOT_FORWARDED">Not Forwarded</option>
            {activeTab === 'student' && <option value="READY_FOR_FINAL">Ready for Final</option>}
            {activeTab === 'student' && <option value="PENDING">Pending</option>}
            {activeTab === 'student' && <option value="FINALIZED">Finalized</option>}
          </select>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 bg-slate-100 rounded-2xl p-1 w-fit">
        {[
          { id: 'section', label: 'Section View', icon: BookOpen },
          { id: 'student', label: 'Student View', icon: Users },
        ].map(tab => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => {
                setActiveTab(tab.id as any);
                setFilterStatus('all');
              }}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                activeTab === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Section View */}
      {activeTab === 'section' && (
        <div className="space-y-5">
          {/* Section summaries */}
          {uniqueSectionsList.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {uniqueSectionsList.map((sec: any) => {
                const secPct = sec.totalSubjects > 0 ? Math.round((sec.fullyForwarded / sec.totalSubjects) * 100) : 0;
                const overall = sec.fullyForwarded === sec.totalSubjects ? 'COMPLETE' : 'PENDING';
                return (
                  <div key={sec.sectionId} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                    <div className="flex items-center justify-between mb-3">
                      <div>
                        <h4 className="text-sm font-black text-slate-900">Section {sec.sectionName}</h4>
                        <p className="text-[10px] text-slate-400">{sec.totalSubjects} Subjects</p>
                      </div>
                      <span className={`text-xs font-bold px-2 py-1 rounded-xl ${
                        overall === 'COMPLETE' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                      }`}>
                        {sec.fullyForwarded}/{sec.totalSubjects} {overall}
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden mb-3">
                      <div
                        className={`h-full rounded-full transition-all ${secPct === 100 ? 'bg-emerald-500' : secPct > 50 ? 'bg-blue-500' : 'bg-amber-500'}`}
                        style={{ width: `${secPct}%` }}
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center text-xs">
                      <div className="p-2 bg-emerald-50 rounded-xl">
                        <p className="text-emerald-600 font-black text-sm">{sec.fullyForwarded}</p>
                        <p className="text-[9px] text-slate-400">Full</p>
                      </div>
                      <div className="p-2 bg-amber-50 rounded-xl">
                        <p className="text-amber-600 font-black text-sm">{sec.partiallyForwarded}</p>
                        <p className="text-[9px] text-slate-400">Partial</p>
                      </div>
                      <div className="p-2 bg-rose-50 rounded-xl">
                        <p className="text-rose-600 font-black text-sm">{sec.notForwarded}</p>
                        <p className="text-[9px] text-slate-400">None</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Subject Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">Subject Forward Status</h3>
              <p className="text-xs text-slate-400 mt-0.5">Professor-wise subject forwarding progress</p>
            </div>
            <div className="overflow-y-auto" style={{ maxHeight: 'calc(100vh - 540px)' }}>
              {loading ? (
                <div className="flex items-center justify-center h-40">
                  <RefreshCw className="w-5 h-5 text-blue-500 animate-spin" />
                </div>
              ) : filteredSubjects.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-40 text-slate-400">
                  <BookOpen className="w-8 h-8 mb-2 opacity-40" />
                  <p className="text-xs">No subjects found</p>
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                    <tr>
                      {['Subject', 'Subject Code', 'Professor', 'Section', 'Total', 'Forwarded', 'Pending', 'Status', 'Actions'].map(h => (
                        <th key={h} className="px-4 py-3 text-left text-[10px] font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSubjects.map((sub: any, i: number) => (
                      <tr key={i} className={`transition-colors hover:bg-slate-50 ${
                        sub.subjectStatus === 'FORWARDED' ? 'bg-emerald-50/20' :
                        sub.subjectStatus === 'NOT_FORWARDED' ? 'bg-rose-50/20' : ''
                      }`}>
                        <td className="px-4 py-3 font-bold text-slate-800">{sub.subjectName}</td>
                        <td className="px-4 py-3">
                          <span className="px-2 py-0.5 rounded-lg bg-blue-100 text-blue-700 font-mono font-bold text-[10px]">{sub.subjectCode}</span>
                        </td>
                        <td className="px-4 py-3 text-slate-600 font-semibold">Prof. {sub.professorName}</td>
                        <td className="px-4 py-3 font-semibold text-slate-700">Sec {sub.sectionName}</td>
                        <td className="px-4 py-3 font-bold text-slate-700">{sub.totalStudents}</td>
                        <td className="px-4 py-3">
                          <div>
                            <span className="font-black text-emerald-600">{sub.forwardedCount}</span>
                            <MiniBar value={sub.forwardedCount} max={sub.totalStudents} color="bg-emerald-500" />
                          </div>
                        </td>
                        <td className="px-4 py-3 font-black text-rose-500">{sub.pendingCount}</td>
                        <td className="px-4 py-3">
                          <SubjectStatusBadge status={sub.subjectStatus} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => setSelectedSubject(sub)}
                              className="flex items-center gap-1 px-3 py-1.5 text-[10px] font-bold text-blue-600 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors"
                            >
                              <Eye className="w-3 h-3" /> View
                            </button>
                            {sub.subjectStatus !== 'FORWARDED' && (
                              <button
                                onClick={() => handleSendReminder(sub)}
                                className="flex items-center gap-1 px-2 py-1.5 text-[10px] font-bold text-amber-600 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors"
                                title="Send reminder to professor"
                              >
                                <BellRing className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/60">
              <p className="text-[11px] text-slate-500">
                {filteredSubjects.length} subjects •&nbsp;
                <span className="text-emerald-600 font-semibold">{fullyForwarded} fully forwarded</span> •&nbsp;
                <span className="text-amber-500 font-semibold">{partiallyForwarded} partial</span> •&nbsp;
                <span className="text-rose-500 font-semibold">{notForwarded} not forwarded</span>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Student View */}
      {activeTab === 'student' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="flex items-center justify-between p-4 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Student NoDues Matrix</h3>
              <p className="text-xs text-slate-400 mt-0.5">Per-student subject forwarding overview</p>
            </div>
            {readyForFinalCount > 0 && (
              <button
                onClick={() => {
                  const ids = filteredStudents
                    .filter((s: any) => s.overallStatus === 'READY_FOR_FINAL')
                    .map((s: any) => s.studentId);
                  setSelectedStudentIds(new Set(ids));
                  setShowFinalize(true);
                }}
                className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors shadow-sm"
              >
                <Shield className="w-3.5 h-3.5" />
                Finalize Ready Students ({readyForFinalCount})
              </button>
            )}
          </div>

          <div className="overflow-y-auto" style={{ maxHeight: 'calc(100vh - 460px)' }}>
            {matrixLoading ? (
              <div className="flex items-center justify-center h-40">
                <RefreshCw className="w-5 h-5 text-blue-500 animate-spin" />
              </div>
            ) : !matrix || filteredStudents.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-40 text-slate-400">
                <Users className="w-8 h-8 mb-2 opacity-40" />
                <p className="text-xs">No students found</p>
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="w-10 px-3 py-3">
                      <input
                        type="checkbox"
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        checked={selectedStudentIds.size === readyForFinalCount && readyForFinalCount > 0}
                        onChange={e => {
                          if (e.target.checked) {
                            const ids = filteredStudents
                              .filter((s: any) => s.overallStatus === 'READY_FOR_FINAL')
                              .map((s: any) => s.studentId);
                            setSelectedStudentIds(new Set(ids));
                          } else {
                            setSelectedStudentIds(new Set());
                          }
                        }}
                      />
                    </th>
                    <th className="px-4 py-3 text-left text-[10px] font-bold text-slate-500 uppercase">Roll No</th>
                    <th className="px-4 py-3 text-left text-[10px] font-bold text-slate-500 uppercase">Student Name</th>
                    {matrix?.subjects?.map((sub: any) => (
                      <th key={sub.id} className="px-3 py-3 text-center text-[10px] font-bold text-slate-500 uppercase">
                        {sub.code}
                      </th>
                    ))}
                    <th className="px-4 py-3 text-left text-[10px] font-bold text-slate-500 uppercase">Progress</th>
                    <th className="px-4 py-3 text-left text-[10px] font-bold text-slate-500 uppercase">Status</th>
                    <th className="px-4 py-3 text-left text-[10px] font-bold text-slate-500 uppercase">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStudents.map((st: any) => {
                    const isReady = st.overallStatus === 'READY_FOR_FINAL';
                    const isFinalized = st.hodFinalStatus === 'FINALIZED';
                    const isSelected = selectedStudentIds.has(st.studentId);

                    return (
                      <tr key={st.studentId} className={`transition-colors ${
                        isSelected ? 'bg-emerald-50/60' :
                        isFinalized ? 'bg-blue-50/20' :
                        isReady ? 'bg-emerald-50/20' :
                        'hover:bg-slate-50/60'
                      }`}>
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
                            checked={isSelected}
                            disabled={!isReady || isFinalized}
                            onChange={() => {
                              const next = new Set(selectedStudentIds);
                              if (next.has(st.studentId)) next.delete(st.studentId);
                              else next.add(st.studentId);
                              setSelectedStudentIds(next);
                            }}
                          />
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-slate-700">{st.rollNumber}</td>
                        <td className="px-4 py-3 font-semibold text-slate-800">{st.studentName}</td>
                        {matrix?.subjects?.map((sub: any) => {
                          const status = st.subjectStatuses?.[sub.code];
                          const iconMap: Record<string, React.ReactNode> = {
                            FORWARDED: <Check className="w-3.5 h-3.5 text-emerald-600" />,
                            READY: <Clock className="w-3.5 h-3.5 text-amber-500" />,
                            PENDING: <XCircle className="w-3.5 h-3.5 text-rose-400" />,
                            'N/A': <span className="text-slate-300 text-[10px]">—</span>,
                          };
                          return (
                            <td key={sub.id} className="px-3 py-3 text-center">
                              <div className="flex items-center justify-center" title={`${sub.name}: ${status}`}>
                                {iconMap[status] || <span className="text-slate-300">?</span>}
                              </div>
                            </td>
                          );
                        })}
                        <td className="px-4 py-3">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] text-slate-500">{st.forwardedCount}/{st.totalEnrolled}</span>
                            </div>
                            <MiniBar value={st.forwardedCount} max={st.totalEnrolled} color={isReady ? 'bg-emerald-500' : 'bg-blue-500'} />
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {isFinalized
                            ? <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-700 border border-blue-200">🏆 Finalized</span>
                            : <StudentStatusBadge status={st.overallStatus} />
                          }
                        </td>
                        <td className="px-4 py-3">
                          {isReady && !isFinalized && (
                            <button
                              onClick={() => {
                                setSelectedStudentIds(new Set([st.studentId]));
                                setShowFinalize(true);
                              }}
                              className="flex items-center gap-1 px-2.5 py-1.5 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors"
                            >
                              <Shield className="w-3 h-3" /> Finalize
                            </button>
                          )}
                          {isFinalized && (
                            <span className="text-[10px] text-blue-500 font-semibold">Cleared ✓</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/60">
            <p className="text-[11px] text-slate-500">
              {filteredStudents.length} students •&nbsp;
              <span className="text-emerald-600 font-semibold">{readyForFinalCount} ready for final</span>
              {selectedStudentIds.size > 0 && <span className="text-blue-600 font-semibold"> • {selectedStudentIds.size} selected</span>}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

export default HODForwardNoDues;
