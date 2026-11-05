import React, { useState, useEffect } from 'react';
import { SlidersHorizontal, CheckCircle2, AlertCircle, Save, Info, RefreshCw } from 'lucide-react';
import api from '../../api/client';

export const ProfessorCriteria: React.FC = () => {
  const [subjects, setSubjects] = useState<any[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');

  const [criteria, setCriteria] = useState({
    minAttendancePct: 75.0,
    minMstMarks: 15.0,
    maxMstMarks: 25.0,
    requiredAssignments: 8,
    mstCalcMethod: 'BEST' as 'BEST' | 'AVERAGE' | 'LATEST' | 'TOTAL',
    assignmentCompletionPct: 100.0,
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

  const fetchCriteria = async () => {
    if (!selectedSubjectId) return;
    setLoading(true);
    try {
      const data = await api.professor.getCriteria(selectedSubjectId);
      if (data) {
        setCriteria({
          minAttendancePct: data.min_attendance_pct ?? 75.0,
          minMstMarks: data.min_mst_marks ?? 15.0,
          maxMstMarks: data.max_mst_marks ?? 25.0,
          requiredAssignments: data.required_assignments ?? 8,
          mstCalcMethod: data.mst_calc_method ?? 'BEST',
          assignmentCompletionPct: data.assignment_completion_pct ?? 100.0,
        });
      }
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
      fetchCriteria();
    }
  }, [selectedSubjectId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSuccessMsg('');
    try {
      await api.professor.saveCriteria({
        subjectId: selectedSubjectId,
        ...criteria
      });
      setSuccessMsg('Subject criteria thresholds updated! All enrolled students automatically re-evaluated.');
      setTimeout(() => setSuccessMsg(''), 5000);
    } catch (err: any) {
      alert(err.message || 'Failed to update criteria');
    } finally {
      setSaving(false);
    }
  };

  const currentSubjectObj = subjects.find(s => s.subject_id === selectedSubjectId);

  return (
    <div className="space-y-6 max-w-4xl">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Subject Clearance Criteria Engine</h2>
          <p className="text-xs text-slate-500">Configure academic clearance thresholds that feed the deterministic eligibility engine</p>
        </div>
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
      </div>

      {successMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2 animate-fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Info Callout */}
      <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 flex items-start gap-3 text-xs text-blue-900">
        <Info className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-bold">Real-Time Deterministic Recalculation Engine</p>
          <p className="text-blue-800 leading-relaxed text-[11px]">
            Updating these thresholds will automatically recalculate every enrolled student's subject status, failed criteria explanations, and institutional No Dues clearance. No manual recalculation is ever required.
          </p>
        </div>
      </div>

      {/* Criteria Form Card */}
      <form onSubmit={handleSave} className="bg-white rounded-2xl border border-slate-200/80 p-6 sm:p-8 shadow-xs space-y-6">
        <div className="border-b border-slate-100 pb-4">
          <h3 className="text-sm font-bold text-slate-900">
            Clearance Rules for {currentSubjectObj?.code} ({currentSubjectObj?.name})
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">Parameters are persisted into the relational database and audited</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
          
          {/* Minimum Attendance */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
            <div className="flex justify-between items-center">
              <label className="font-bold text-slate-800">Minimum Attendance Threshold</label>
              <span className="text-xs font-mono font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
                {criteria.minAttendancePct}%
              </span>
            </div>
            <p className="text-[11px] text-slate-500">Students with attendance below this percentage trigger Extra Assignment</p>
            <input
              type="range"
              min={50}
              max={100}
              step={1}
              value={criteria.minAttendancePct}
              onChange={(e) => setCriteria({ ...criteria, minAttendancePct: Number(e.target.value) })}
              className="w-full cursor-pointer accent-blue-600"
            />
            <div className="flex justify-between text-[10px] text-slate-400 font-mono">
              <span>50%</span>
              <span>75% (Standard)</span>
              <span>100%</span>
            </div>
          </div>

          {/* Minimum MST Marks */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
            <div className="flex justify-between items-center">
              <label className="font-bold text-slate-800">Minimum MST Score</label>
              <span className="text-xs font-mono font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
                {criteria.minMstMarks} / {criteria.maxMstMarks} Marks
              </span>
            </div>
            <p className="text-[11px] text-slate-500">Passing score required on internal mid-semester evaluations</p>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div>
                <span className="block text-[10px] text-slate-400 mb-1">Passing Mark</span>
                <input
                  type="number"
                  min={0}
                  max={criteria.maxMstMarks}
                  step={0.5}
                  value={criteria.minMstMarks}
                  onChange={(e) => setCriteria({ ...criteria, minMstMarks: Number(e.target.value) })}
                  className="w-full px-3 py-1.5 border rounded-lg bg-white font-bold"
                />
              </div>
              <div>
                <span className="block text-[10px] text-slate-400 mb-1">Max Marks</span>
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={criteria.maxMstMarks}
                  onChange={(e) => setCriteria({ ...criteria, maxMstMarks: Number(e.target.value) })}
                  className="w-full px-3 py-1.5 border rounded-lg bg-white font-bold"
                />
              </div>
            </div>
          </div>

          {/* MST Calculation Method */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
            <label className="font-bold text-slate-800 block">MST Evaluation Formula</label>
            <p className="text-[11px] text-slate-500">How multiple internal tests are aggregated into the final score</p>
            <select
              value={criteria.mstCalcMethod}
              onChange={(e: any) => setCriteria({ ...criteria, mstCalcMethod: e.target.value })}
              className="w-full px-3 py-2 border rounded-xl bg-white font-semibold text-slate-800"
            >
              <option value="BEST">Best Score (Highest of MST 1, MST 2)</option>
              <option value="AVERAGE">Average of Conducted MSTs</option>
              <option value="LATEST">Latest Conducted MST</option>
              <option value="TOTAL">Cumulative Total Score</option>
            </select>
          </div>

          {/* Required Assignments */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
            <div className="flex justify-between items-center">
              <label className="font-bold text-slate-800">Required Assignments</label>
              <span className="text-xs font-mono font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
                {criteria.requiredAssignments} Assignments
              </span>
            </div>
            <p className="text-[11px] text-slate-500">Number of assignments that must be submitted and evaluated</p>
            <input
              type="number"
              min={1}
              max={20}
              value={criteria.requiredAssignments}
              onChange={(e) => setCriteria({ ...criteria, requiredAssignments: Number(e.target.value) })}
              className="w-full px-3 py-2 border rounded-xl bg-white font-bold text-slate-800"
            />
          </div>

        </div>

        {/* Submit */}
        <div className="flex items-center justify-between pt-4 border-t border-slate-100">
          <p className="text-[11px] text-slate-400">All alterations are stamped in the immutable audit log</p>
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs flex items-center gap-2 shadow-xs transition-colors"
          >
            {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save & Recalculate Course
          </button>
        </div>
      </form>

    </div>
  );
};

export default ProfessorCriteria;
