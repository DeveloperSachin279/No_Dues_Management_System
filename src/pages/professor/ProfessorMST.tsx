import React, { useState, useEffect } from 'react';
import { FileCheck2, Edit2, Search, Save, AlertCircle, CheckCircle2, ChevronDown, X } from 'lucide-react';
import api from '../../api/client';
import { StatusBadge } from '../../components/common/StatusBadge';

export const ProfessorMST: React.FC = () => {
  const [subjects, setSubjects] = useState<any[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState<number>(1);
  const [selectedSectionId, setSelectedSectionId] = useState<number>(1);
  const [students, setStudents] = useState<any[]>([]);
  const [mstRecords, setMstRecords] = useState<any[]>([]);
  const [criteria, setCriteria] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Edit Modal State
  const [editingEntry, setEditingEntry] = useState<any>(null);
  const [inputMarks, setInputMarks] = useState<number>(18);
  const [inputMstName, setInputMstName] = useState<string>('MST 1');
  const [inputReason, setInputReason] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const fetchSubjects = async () => {
    try {
      const subs = await api.professor.getMySubjects();
      setSubjects(subs);
      if (subs.length > 0) {
        setSelectedSubjectId(subs[0].subject_id);
        setSelectedSectionId(subs[0].section_id);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchMstData = async () => {
    if (!selectedSubjectId || !selectedSectionId) return;
    setLoading(true);
    try {
      const data = await api.professor.getMstMarks(selectedSubjectId, selectedSectionId);
      setStudents(data.students || []);
      setMstRecords(data.mstRecords || []);
      setCriteria(data.criteria || {});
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
    if (selectedSubjectId && selectedSectionId) {
      fetchMstData();
    }
  }, [selectedSubjectId, selectedSectionId]);

  const handleSaveMarks = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const marksNum = Number(inputMarks);
    const maxMarks = Number(criteria?.max_mst_marks || 25);

    if (isNaN(marksNum) || marksNum < 0 || marksNum > maxMarks) {
      setErrorMsg(`Marks obtained must be between 0 and ${maxMarks}.`);
      return;
    }

    try {
      await api.professor.saveMstRecord({
        studentId: editingEntry.id,
        subjectId: selectedSubjectId,
        mstName: inputMstName,
        marksObtained: marksNum,
        maxMarks,
        date: new Date().toISOString().split('T')[0],
        reason: inputReason || 'Routine score update'
      });

      setSuccessMsg('Marks saved & eligibility recalculated!');
      setEditingEntry(null);
      fetchMstData();
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save marks');
    }
  };

  const getStudentMarks = (studentId: number, mstName: string) => {
    const rec = mstRecords.find(r => r.student_id === studentId && r.mst_name === mstName);
    return rec ? rec.marks_obtained : '-';
  };

  const calculateFinalMst = (studentId: number) => {
    const recs = mstRecords.filter(r => r.student_id === studentId);
    if (recs.length === 0) return 0;
    const method = criteria?.mst_calc_method || 'BEST';
    if (method === 'BEST') {
      return Math.max(...recs.map(r => Number(r.marks_obtained)));
    } else if (method === 'AVERAGE') {
      const sum = recs.reduce((a, b) => a + Number(b.marks_obtained), 0);
      return Number((sum / recs.length).toFixed(1));
    } else {
      return Number(recs[recs.length - 1].marks_obtained);
    }
  };

  const filteredStudents = students.filter(s =>
    s.roll_number.toLowerCase().includes(search.toLowerCase()) ||
    s.full_name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">MST / Internal Assessment Marks</h2>
          <p className="text-xs text-slate-500">Record Mid-Semester Test marks, enforce criteria limits, and trace score edits</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={`${selectedSubjectId}_${selectedSectionId}`}
            onChange={(e) => {
              const [subId, secId] = e.target.value.split('_').map(Number);
              setSelectedSubjectId(subId);
              setSelectedSectionId(secId);
            }}
            className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 shadow-xs"
          >
            {subjects.map(s => (
              <option key={`${s.subject_id}_${s.section_id}`} value={`${s.subject_id}_${s.section_id}`}>
                {s.code} - {s.name} (Sec {s.section_name})
              </option>
            ))}
          </select>
        </div>
      </div>

      {successMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Criteria Info Banner */}
      <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200/80 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-blue-900">
          <span className="font-bold">Evaluation Rule:</span>
          <span>Method: <strong>{criteria?.mst_calc_method || 'BEST'}</strong> MST</span>
          <span>•</span>
          <span>Min Passing Threshold: <strong>{criteria?.min_mst_marks || 15} / {criteria?.max_mst_marks || 25}</strong></span>
        </div>
        <span className="text-[11px] text-blue-700 font-medium">Scores below threshold trigger Extra Assignment automatically</span>
      </div>

      {/* Search Bar */}
      <div className="bg-white p-3 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
        <div className="relative w-full max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search students..."
            className="w-full pl-9 pr-4 py-1.5 rounded-lg border border-slate-200 text-xs"
          />
        </div>
        <span className="text-xs text-slate-500">{filteredStudents.length} students</span>
      </div>

      {/* Student Marks Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Roll Number</th>
                <th>Student Name</th>
                <th>MST 1 (/25)</th>
                <th>MST 2 (/25)</th>
                <th>Calculated Score</th>
                <th>Criteria Check</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredStudents.map((st) => {
                const finalScore = calculateFinalMst(st.id);
                const isPassing = finalScore >= (criteria?.min_mst_marks || 15);
                const m1 = getStudentMarks(st.id, 'MST 1');
                const m2 = getStudentMarks(st.id, 'MST 2');

                return (
                  <tr key={st.id}>
                    <td className="font-mono text-xs font-bold text-slate-800">{st.roll_number}</td>
                    <td className="font-semibold text-slate-900 text-xs">{st.full_name}</td>
                    <td className="font-mono text-xs font-semibold text-slate-700">{m1}</td>
                    <td className="font-mono text-xs font-semibold text-slate-700">{m2}</td>
                    <td>
                      <span className="font-mono text-xs font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                        {finalScore} / {criteria?.max_mst_marks || 25}
                      </span>
                    </td>
                    <td>
                      {isPassing ? (
                        <span className="badge-cleared">Cleared</span>
                      ) : (
                        <span className="badge-extra">Below Min ({criteria?.min_mst_marks})</span>
                      )}
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEntry(st);
                            setInputMstName('MST 1');
                            setInputMarks(m1 !== '-' ? Number(m1) : 18);
                            setInputReason('');
                            setErrorMsg('');
                          }}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-blue-50 hover:text-blue-600 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors"
                        >
                          <Edit2 className="w-3 h-3" /> Update Marks
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Marks Modal */}
      {editingEntry && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md p-6 animate-fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Enter / Update MST Marks</h3>
                <p className="text-xs text-slate-500">{editingEntry.roll_number} - {editingEntry.full_name}</p>
              </div>
              <button onClick={() => setEditingEntry(null)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 mb-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSaveMarks} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Assessment Name</label>
                <select
                  value={inputMstName}
                  onChange={(e) => {
                    setInputMstName(e.target.value);
                    const curr = getStudentMarks(editingEntry.id, e.target.value);
                    if (curr !== '-') setInputMarks(Number(curr));
                  }}
                  className="w-full px-3 py-2 border rounded-xl bg-white"
                >
                  <option value="MST 1">Mid-Semester Test 1 (MST 1)</option>
                  <option value="MST 2">Mid-Semester Test 2 (MST 2)</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Marks Obtained (Max: {criteria?.max_mst_marks || 25})
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max={criteria?.max_mst_marks || 25}
                  required
                  value={inputMarks}
                  onChange={(e) => setInputMarks(Number(e.target.value))}
                  className="w-full px-3 py-2 border rounded-xl font-mono text-base font-bold text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Change Reason (Audited)</label>
                <input
                  type="text"
                  placeholder="e.g. Re-evaluation of Question 3 or re-test"
                  value={inputReason}
                  onChange={(e) => setInputReason(e.target.value)}
                  className="w-full px-3 py-2 border rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  className="px-4 py-2 border rounded-xl font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold shadow-xs"
                >
                  Save & Recalculate
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

export default ProfessorMST;
