import React, { useState, useEffect } from 'react';
import { Users, Search, Filter, Plus, FileSpreadsheet, Download, CheckCircle2, AlertTriangle, Eye, X } from 'lucide-react';
import api from '../../api/client';
import { StatusBadge } from '../../components/common/StatusBadge';
import { ExcelUploadModal } from '../../components/excel/ExcelUploadModal';

export const HODStudents: React.FC = () => {
  const [students, setStudents] = useState<any[]>([]);
  const [sections, setSections] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [selectedSection, setSelectedSection] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('');

  // Modals
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedStudentDetails, setSelectedStudentDetails] = useState<any>(null);

  const [formData, setFormData] = useState({
    rollNumber: '',
    fullName: '',
    email: '',
    phone: '',
    departmentId: 1,
    sectionId: 1,
    semesterId: 3,
  });

  const fetchData = async () => {
    setLoading(true);
    try {
      const [stList, secList] = await Promise.all([
        api.hod.getStudents({
          sectionId: selectedSection || undefined,
          search: search || undefined,
          status: selectedStatus || undefined
        }),
        api.hod.getSections()
      ]);
      setStudents(stList);
      setSections(secList);
    } catch (err) {
      console.error('Failed to load students:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [selectedSection, selectedStatus]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchData();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.hod.createStudent(formData);
      setShowAddModal(false);
      setFormData({
        rollNumber: '',
        fullName: '',
        email: '',
        phone: '',
        departmentId: 1,
        sectionId: 1,
        semesterId: 3,
      });
      fetchData();
    } catch (err: any) {
      alert(err.message || 'Failed to create student');
    }
  };

  const exportToCsv = () => {
    const headers = ['Roll Number', 'Full Name', 'Email', 'Section', 'Cleared Subjects', 'Total Subjects', 'Overall Status'];
    const rows = students.map(s => [
      s.roll_number,
      `"${s.full_name}"`,
      s.email,
      s.section_name,
      s.clearedCount,
      s.totalSubjects,
      s.overallStatus
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Student_No_Dues_Roster_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Student Database & Eligibility</h2>
          <p className="text-xs text-slate-500">Live roster of enrolled engineering students and current clearance standings</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowUploadModal(true)}
            className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Upload Excel
          </button>
          <button
            onClick={exportToCsv}
            className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <Download className="w-4 h-4 text-blue-600" /> Export CSV
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <form onSubmit={handleSearchSubmit} className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by student name or roll number..."
            className="w-full pl-9 pr-4 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500"
          />
        </form>

        <div className="flex items-center gap-2 text-xs">
          <select
            value={selectedSection}
            onChange={(e) => setSelectedSection(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-medium"
          >
            <option value="">All Sections</option>
            {sections.map(s => (
              <option key={s.id} value={s.id}>Section {s.name}</option>
            ))}
          </select>

          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-medium"
          >
            <option value="">All Statuses</option>
            <option value="NO DUES CLEARED">Cleared</option>
            <option value="PENDING">Pending</option>
            <option value="EXTRA ASSIGNMENT REQUIRED">Extra Assignment</option>
          </select>

          <button
            onClick={fetchData}
            className="px-3 py-1.5 bg-slate-900 text-white font-semibold rounded-lg hover:bg-slate-800 transition-colors"
          >
            Apply
          </button>
        </div>
      </div>

      {/* Students Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Roll Number</th>
                <th>Student Name</th>
                <th>Section</th>
                <th>Cleared Subjects</th>
                <th>Progress</th>
                <th>Overall Status</th>
                <th>Certificate</th>
              </tr>
            </thead>
            <tbody>
              {students.map((st) => (
                <tr key={st.id}>
                  <td className="font-mono text-xs font-bold text-slate-800">{st.roll_number}</td>
                  <td>
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center shrink-0">
                        {st.full_name.charAt(0)}
                      </div>
                      <div>
                        <p className="font-semibold text-slate-900 text-xs">{st.full_name}</p>
                        <p className="text-[10px] text-slate-400">{st.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="text-xs font-medium text-slate-600">Section {st.section_name || 'A'}</td>
                  <td className="text-xs font-semibold text-slate-800">
                    {st.clearedCount} / {st.totalSubjects}
                  </td>
                  <td className="w-36">
                    <div className="flex items-center gap-2">
                      <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                        <div
                          className={`h-2 rounded-full ${
                            st.overallStatus === 'NO DUES CLEARED'
                              ? 'bg-emerald-500'
                              : st.overallStatus === 'EXTRA ASSIGNMENT REQUIRED'
                              ? 'bg-rose-500'
                              : 'bg-amber-500'
                          }`}
                          style={{ width: `${st.clearancePct || 0}%` }}
                        ></div>
                      </div>
                      <span className="text-[10px] font-mono font-bold text-slate-500">
                        {st.clearancePct || 0}%
                      </span>
                    </div>
                  </td>
                  <td>
                    <StatusBadge status={st.overallStatus} size="sm" />
                  </td>
                  <td>
                    {st.hasCertificate ? (
                      <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Issued
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">Not Eligible</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Excel Upload Modal */}
      <ExcelUploadModal
        isOpen={showUploadModal}
        onClose={() => setShowUploadModal(false)}
        type="students"
        onSuccess={() => fetchData()}
      />

    </div>
  );
};

export default HODStudents;
