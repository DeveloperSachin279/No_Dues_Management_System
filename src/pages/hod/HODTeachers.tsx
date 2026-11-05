import React, { useState, useEffect } from 'react';
import { UserPlus, Search, Edit2, ShieldAlert, KeyRound, Check, X, BookOpen, Layers } from 'lucide-react';
import api from '../../api/client';
import { StatusBadge } from '../../components/common/StatusBadge';

export const HODTeachers: React.FC = () => {
  const [teachers, setTeachers] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [sections, setSections] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [selectedProf, setSelectedProf] = useState<any>(null);

  // Form states
  const [formData, setFormData] = useState({
    fullName: '',
    employeeId: '',
    email: '',
    phone: '',
    departmentId: 1,
    designation: 'Assistant Professor',
    username: '',
    password: 'prof123',
    assignedSubjectIds: [] as number[],
    assignedSectionId: 1
  });

  const [assignData, setAssignData] = useState({
    professorId: 0,
    subjectId: 0,
    sectionId: 1
  });

  const fetchData = async () => {
    setLoading(true);
    try {
      const [tData, subData, secData] = await Promise.all([
        api.hod.getTeachers(),
        api.hod.getSubjects(),
        api.hod.getSections()
      ]);
      setTeachers(tData);
      setSubjects(subData);
      setSections(secData);
    } catch (err) {
      console.error('Failed to load teachers:', err);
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
      await api.hod.createTeacher(formData);
      setShowAddModal(false);
      setFormData({
        fullName: '',
        employeeId: '',
        email: '',
        phone: '',
        departmentId: 1,
        designation: 'Assistant Professor',
        username: '',
        password: 'prof123',
        assignedSubjectIds: [],
        assignedSectionId: 1
      });
      fetchData();
    } catch (err: any) {
      alert(err.message || 'Failed to create professor');
    }
  };

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.hod.assignSubject(assignData);
      setShowAssignModal(false);
      fetchData();
    } catch (err: any) {
      alert(err.message || 'Failed to assign subject');
    }
  };

  const toggleStatus = async (prof: any) => {
    const newStatus = prof.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await api.hod.updateTeacher(prof.id, { status: newStatus });
      fetchData();
    } catch (err: any) {
      alert(err.message || 'Failed to update status');
    }
  };

  const filteredTeachers = teachers.filter(t =>
    t.fullName.toLowerCase().includes(search.toLowerCase()) ||
    t.employeeId.toLowerCase().includes(search.toLowerCase()) ||
    t.email.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Teacher Management</h2>
          <p className="text-xs text-slate-500">Configure faculty members, credentials, and subject-section assignments</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setShowAddModal(true)}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <UserPlus className="w-4 h-4" /> Create Teacher Account
          </button>
        </div>
      </div>

      {/* Filter / Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between gap-4">
        <div className="relative w-full max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, employee ID, or email..."
            className="w-full pl-9 pr-4 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500"
          />
        </div>
        <span className="text-xs text-slate-500 font-medium">
          Showing {filteredTeachers.length} of {teachers.length} faculty members
        </span>
      </div>

      {/* Teachers Roster Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Professor</th>
                <th>Employee ID</th>
                <th>Designation</th>
                <th>Contact</th>
                <th>Assigned Subjects & Sections</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredTeachers.map((prof) => (
                <tr key={prof.id}>
                  <td>
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 font-bold text-xs flex items-center justify-center shrink-0">
                        {prof.fullName.charAt(0)}
                      </div>
                      <div>
                        <p className="font-semibold text-slate-900 text-xs">{prof.fullName}</p>
                        <p className="text-[10px] text-slate-400 font-mono">{prof.username}</p>
                      </div>
                    </div>
                  </td>
                  <td className="font-mono text-xs font-semibold text-slate-700">{prof.employeeId}</td>
                  <td className="text-xs text-slate-600">{prof.designation}</td>
                  <td className="text-xs text-slate-600">
                    <p>{prof.email}</p>
                    <p className="text-[10px] text-slate-400">{prof.phone}</p>
                  </td>
                  <td className="text-xs">
                    {prof.assignedSubjects?.length > 0 ? (
                      <div className="flex flex-wrap gap-1 max-w-xs">
                        {prof.assignedSubjects.map((s: any, idx: number) => (
                          <span key={idx} className="bg-slate-100 border border-slate-200 text-slate-800 px-1.5 py-0.5 rounded text-[10px] font-mono">
                            {s.subject_code} (Sec {s.section_name})
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400 italic">No subjects assigned</span>
                    )}
                  </td>
                  <td>
                    <button
                      onClick={() => toggleStatus(prof)}
                      title="Click to toggle status"
                      className="cursor-pointer"
                    >
                      <StatusBadge status={prof.status} size="sm" showIcon={false} />
                    </button>
                  </td>
                  <td>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => {
                          setAssignData({ professorId: prof.id, subjectId: subjects[0]?.id || 1, sectionId: sections[0]?.id || 1 });
                          setSelectedProf(prof);
                          setShowAssignModal(true);
                        }}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-blue-50 hover:text-blue-600 text-slate-700 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors"
                      >
                        <BookOpen className="w-3 h-3" /> Assign
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Create Teacher */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg p-6 animate-fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <h3 className="text-sm font-bold text-slate-900">Create Professor Account</h3>
              <button onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={formData.fullName}
                    onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                    placeholder="Prof. John Doe"
                    className="w-full px-3 py-2 border rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Employee ID</label>
                  <input
                    type="text"
                    required
                    value={formData.employeeId}
                    onChange={(e) => setFormData({ ...formData, employeeId: e.target.value.toUpperCase() })}
                    placeholder="T010"
                    className="w-full px-3 py-2 border rounded-xl font-mono uppercase"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="john@college.edu"
                    className="w-full px-3 py-2 border rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    placeholder="+91 98765 00000"
                    className="w-full px-3 py-2 border rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Designation</label>
                  <select
                    value={formData.designation}
                    onChange={(e) => setFormData({ ...formData, designation: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl bg-white"
                  >
                    <option value="Professor">Professor</option>
                    <option value="Associate Professor">Associate Professor</option>
                    <option value="Assistant Professor">Assistant Professor</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Department</label>
                  <select
                    value={formData.departmentId}
                    onChange={(e) => setFormData({ ...formData, departmentId: Number(e.target.value) })}
                    className="w-full px-3 py-2 border rounded-xl bg-white"
                  >
                    <option value={1}>AI&DS</option>
                    <option value={2}>CSE</option>
                    <option value={3}>ECE</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Username</label>
                  <input
                    type="text"
                    required
                    value={formData.username}
                    onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                    placeholder="prof_john"
                    className="w-full px-3 py-2 border rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Default Password</label>
                  <input
                    type="password"
                    required
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl"
                  />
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
                  Create Faculty Account
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Assign Subject & Section */}
      {showAssignModal && selectedProf && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md p-6 animate-fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Assign Subject & Section</h3>
                <p className="text-xs text-slate-500">{selectedProf.fullName} ({selectedProf.employeeId})</p>
              </div>
              <button onClick={() => setShowAssignModal(false)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAssign} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Select Subject</label>
                <select
                  value={assignData.subjectId}
                  onChange={(e) => setAssignData({ ...assignData, subjectId: Number(e.target.value) })}
                  className="w-full px-3 py-2 border rounded-xl bg-white"
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} - {s.name} ({s.credits} Credits)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Select Section</label>
                <select
                  value={assignData.sectionId}
                  onChange={(e) => setAssignData({ ...assignData, sectionId: Number(e.target.value) })}
                  className="w-full px-3 py-2 border rounded-xl bg-white"
                >
                  {sections.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      Section {sec.name} ({sec.department_code || 'AI&DS'} - {sec.semester_name || 'Sem 3'})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAssignModal(false)}
                  className="px-4 py-2 border rounded-xl font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold shadow-xs"
                >
                  Confirm Assignment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

export default HODTeachers;
