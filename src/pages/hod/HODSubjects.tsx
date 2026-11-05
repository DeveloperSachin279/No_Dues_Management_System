import React, { useState, useEffect } from 'react';
import { BookOpen, Plus, Users, Layers, Award, SlidersHorizontal, X } from 'lucide-react';
import api from '../../api/client';

export const HODSubjects: React.FC = () => {
  const [subjects, setSubjects] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [sections, setSections] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);

  const [formData, setFormData] = useState({
    code: '',
    name: '',
    departmentId: 1,
    semesterId: 3,
    credits: 3,
    minAttendance: 75,
    minMst: 15,
    reqAssignments: 8
  });

  const fetchData = async () => {
    setLoading(true);
    try {
      const [subData, tData, secData] = await Promise.all([
        api.hod.getSubjects(),
        api.hod.getTeachers(),
        api.hod.getSections()
      ]);
      setSubjects(subData);
      setTeachers(tData);
      setSections(secData);
    } catch (err) {
      console.error('Failed to load subjects:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.hod.createSubject(formData);
      setShowAddModal(false);
      setFormData({
        code: '',
        name: '',
        departmentId: 1,
        semesterId: 3,
        credits: 3,
        minAttendance: 75,
        minMst: 15,
        reqAssignments: 8
      });
      fetchData();
    } catch (err: any) {
      alert(err.message || 'Failed to create subject');
    }
  };

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Curriculum & Subject Directory</h2>
          <p className="text-xs text-slate-500">Configured engineering subjects, faculty allocations, and clearance requirements</p>
        </div>
        <button
          onClick={() => setShowAddModal(true)}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
        >
          <Plus className="w-4 h-4" /> Add New Subject
        </button>
      </div>

      {/* Subjects Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {subjects.map((sub) => (
          <div key={sub.id} className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between hover:border-slate-300 transition-all">
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                  {sub.code}
                </span>
                <span className="text-xs text-slate-500 font-semibold">{sub.credits} Credits</span>
              </div>
              <h3 className="text-sm font-bold text-slate-900 line-clamp-1">{sub.name}</h3>
              <p className="text-xs text-slate-400 mt-0.5">{sub.department_code} • {sub.semester_name}</p>

              {/* Threshold Criteria Summary */}
              <div className="mt-4 p-3 rounded-xl bg-slate-50 border border-slate-100 text-[11px] space-y-1.5">
                <div className="flex justify-between text-slate-600">
                  <span>Min Attendance:</span>
                  <span className="font-bold text-slate-800">{sub.criteria?.min_attendance_pct || 75}%</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Min MST Score:</span>
                  <span className="font-bold text-slate-800">{sub.criteria?.min_mst_marks || 15} / 25 ({sub.criteria?.mst_calc_method || 'BEST'})</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Mandatory Assignments:</span>
                  <span className="font-bold text-slate-800">{sub.criteria?.required_assignments || 8}</span>
                </div>
              </div>
            </div>

            {/* Assigned Professors Footer */}
            <div className="mt-4 pt-3 border-t border-slate-100">
              <p className="text-[10px] uppercase font-bold text-slate-400 mb-1.5">Assigned Faculty:</p>
              {sub.assignedProfessors?.length > 0 ? (
                <div className="space-y-1">
                  {sub.assignedProfessors.map((p: any, idx: number) => (
                    <div key={idx} className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700 truncate">{p.full_name}</span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 bg-slate-100 rounded text-slate-600">
                        Sec {p.section_name}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <span className="text-xs text-slate-400 italic">No faculty assigned</span>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Modal: Add Subject */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg p-6 animate-fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <h3 className="text-sm font-bold text-slate-900">Add Academic Subject</h3>
              <button onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Subject Code</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. BCS308"
                    value={formData.code}
                    onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
                    className="w-full px-3 py-2 border rounded-xl font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Credits</label>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    value={formData.credits}
                    onChange={(e) => setFormData({ ...formData, credits: Number(e.target.value) })}
                    className="w-full px-3 py-2 border rounded-xl"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Subject Full Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Cloud Computing & Distributed Systems"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3 py-2 border rounded-xl"
                />
              </div>

              <div className="pt-2 border-t border-slate-100">
                <p className="font-bold text-slate-800 mb-2">Subject Clearance Thresholds</p>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Min Attendance (%)</label>
                    <input
                      type="number"
                      min={50}
                      max={100}
                      value={formData.minAttendance}
                      onChange={(e) => setFormData({ ...formData, minAttendance: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 border rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Min MST Marks (/25)</label>
                    <input
                      type="number"
                      min={0}
                      max={25}
                      value={formData.minMst}
                      onChange={(e) => setFormData({ ...formData, minMst: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 border rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Req Assignments</label>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      value={formData.reqAssignments}
                      onChange={(e) => setFormData({ ...formData, reqAssignments: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 border rounded-lg"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 border rounded-xl font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold shadow-xs"
                >
                  Create Subject
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

export default HODSubjects;
