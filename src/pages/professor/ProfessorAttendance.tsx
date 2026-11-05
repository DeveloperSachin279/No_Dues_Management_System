import React, { useState, useEffect } from 'react';
import {
  Calendar,
  Users,
  CheckCircle2,
  XCircle,
  Clock,
  Download,
  Upload,
  Search,
  Send,
  Edit2,
  FileText,
  FileSpreadsheet,
  BarChart2,
  Check,
  X,
  AlertCircle,
  History,
  ChevronDown
} from 'lucide-react';
import api from '../../api/client';
import { DonutChart } from '../../components/charts/DonutChart';
import { AttendanceTrendChart } from '../../components/charts/AttendanceTrendChart';
import { ExcelUploadModal } from '../../components/excel/ExcelUploadModal';

export const ProfessorAttendance: React.FC = () => {
  const [subjects, setSubjects] = useState<any[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState<number>(1);
  const [selectedSectionId, setSelectedSectionId] = useState<number>(1);
  const [selectedDate, setSelectedDate] = useState<string>('2026-10-04');
  const [lectureType, setLectureType] = useState<'Theory' | 'Lab' | 'Tutorial' | 'Other'>('Theory');

  // Attendance Data
  const [students, setStudents] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Modals
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [editingRecord, setEditingRecord] = useState<any>(null);
  const [editStatus, setEditStatus] = useState<string>('PRESENT');
  const [editReason, setEditReason] = useState<string>('');

  // Selected checkboxes
  const [selectedRows, setSelectedRows] = useState<number[]>([]);

  // Feedback toast
  const [toastMsg, setToastMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const fetchSubjects = async () => {
    try {
      const subs = await api.professor.getMySubjects();
      setSubjects(subs);
      if (subs.length > 0) {
        setSelectedSubjectId(subs[0].subject_id);
        setSelectedSectionId(subs[0].section_id);
      }
    } catch (err) {
      console.error('Failed to load my subjects:', err);
    }
  };

  const fetchAttendanceData = async (subId = selectedSubjectId, secId = selectedSectionId, date = selectedDate) => {
    if (!subId || !secId) return;
    setLoading(true);
    try {
      const [res, hist] = await Promise.all([
        api.professor.getAttendanceStudents(subId, secId, date),
        api.professor.getAttendanceHistory(subId, secId)
      ]);
      setStudents(res.students || []);
      setHistory(hist || []);
    } catch (err: any) {
      console.error('Failed to fetch attendance:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSubjects();
  }, []);

  useEffect(() => {
    if (selectedSubjectId && selectedSectionId) {
      fetchAttendanceData(selectedSubjectId, selectedSectionId, selectedDate);
    }
  }, [selectedSubjectId, selectedSectionId, selectedDate]);

  // Bulk actions
  const markAll = (status: 'PRESENT' | 'ABSENT' | 'LEAVE') => {
    setStudents(prev =>
      prev.map(st => {
        if (selectedRows.length === 0 || selectedRows.includes(st.studentId)) {
          return { ...st, todayStatus: status };
        }
        return st;
      })
    );
  };

  const toggleStudentStatus = (studentId: number) => {
    setStudents(prev =>
      prev.map(st => {
        if (st.studentId === studentId) {
          const next = st.todayStatus === 'PRESENT' ? 'ABSENT' : st.todayStatus === 'ABSENT' ? 'LEAVE' : 'PRESENT';
          return { ...st, todayStatus: next };
        }
        return st;
      })
    );
  };

  // Submit attendance
  const handleSubmitAttendance = async () => {
    try {
      const payload = {
        subjectId: selectedSubjectId,
        sectionId: selectedSectionId,
        date: selectedDate,
        lectureType,
        records: students.map(s => ({
          studentId: s.studentId,
          status: s.todayStatus
        }))
      };

      const res = await api.professor.submitAttendance(payload);
      setToastMsg({ type: 'success', text: 'Attendance submitted successfully & eligibility recalculated!' });
      fetchAttendanceData();
    } catch (err: any) {
      setToastMsg({ type: 'error', text: err.message || 'Failed to submit attendance' });
    }
    setTimeout(() => setToastMsg(null), 5000);
  };

  // Edit submitted record
  const handleSaveEdit = async () => {
    if (!editingRecord) return;
    try {
      await api.professor.editAttendanceRecord({
        attendanceRecordId: editingRecord.id,
        newStatus: editStatus,
        reason: editReason
      });
      setToastMsg({ type: 'success', text: 'Record updated & eligibility recalculated!' });
      setEditingRecord(null);
      fetchAttendanceData();
    } catch (err: any) {
      alert(err.message || 'Failed to edit record');
    }
  };

  // Calculations for current today state
  const presentCount = students.filter(s => s.todayStatus === 'PRESENT').length;
  const absentCount = students.filter(s => s.todayStatus === 'ABSENT').length;
  const leaveCount = students.filter(s => s.todayStatus === 'LEAVE').length;
  const totalCount = students.length || 60;
  const todayPct = totalCount > 0 ? ((presentCount / totalCount) * 100).toFixed(1) : '86.7';

  const donutData = [
    { name: 'Present', value: presentCount || 52, color: '#10b981' },
    { name: 'Absent', value: absentCount || 6, color: '#f43f5e' },
    { name: 'Leave', value: leaveCount || 2, color: '#3b82f6' }
  ];

  const filteredStudents = students.filter(s => {
    const matchesSearch =
      s.rollNumber.toLowerCase().includes(search.toLowerCase()) ||
      s.studentName.toLowerCase().includes(search.toLowerCase());
    const matchesStatus = statusFilter === 'ALL' || s.todayStatus === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const currentSubjectObj = subjects.find(s => s.subject_id === selectedSubjectId);

  return (
    <div className="space-y-6">
      
      {/* Top Breadcrumb & Action Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-xs text-slate-400 font-medium mb-1">
            Dashboard &gt; Attendance &gt; <span className="text-slate-700 font-bold">{currentSubjectObj?.code || 'DBMS'} (Section {currentSubjectObj?.section_name || 'A'})</span>
          </div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Attendance Management</h2>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => api.excel.downloadTemplate('attendance')}
            className="px-3.5 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <Download className="w-3.5 h-3.5" /> Download Template
          </button>
          <button
            onClick={() => setShowUploadModal(true)}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <Upload className="w-3.5 h-3.5" /> Upload Excel
          </button>
        </div>
      </div>

      {/* Toast Alert */}
      {toastMsg && (
        <div className={`p-4 rounded-xl text-xs font-semibold flex items-center justify-between border ${
          toastMsg.type === 'success'
            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
            : 'bg-rose-50 text-rose-800 border-rose-200'
        } animate-fade-in`}>
          <div className="flex items-center gap-2">
            {toastMsg.type === 'success' ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <AlertCircle className="w-4 h-4 text-rose-600" />}
            <span>{toastMsg.text}</span>
          </div>
          <button onClick={() => setToastMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Metrics Cards Row matching Image 1 */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {/* Subject Selector Card */}
        <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-slate-900 text-xs truncate">
                {currentSubjectObj?.code || 'DBMS'} ({currentSubjectObj?.section_name || 'A'})
              </span>
            </div>
            <p className="text-[10px] text-slate-400 font-mono mt-0.5">{currentSubjectObj?.name || 'BCS301'}</p>
          </div>
          <select
            value={`${selectedSubjectId}_${selectedSectionId}`}
            onChange={(e) => {
              const [subId, secId] = e.target.value.split('_').map(Number);
              setSelectedSubjectId(subId);
              setSelectedSectionId(secId);
            }}
            className="w-6 h-6 opacity-0 absolute cursor-pointer"
          >
            {subjects.map(s => (
              <option key={`${s.subject_id}_${s.section_id}`} value={`${s.subject_id}_${s.section_id}`}>
                {s.code} (Sec {s.section_name})
              </option>
            ))}
          </select>
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 pointer-events-none" />
        </div>

        {/* Total Students */}
        <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[10px] text-slate-400 uppercase font-semibold">Total Students</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5">{totalCount}</p>
          </div>
          <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
            <Users className="w-4 h-4" />
          </div>
        </div>

        {/* Present Today */}
        <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[10px] text-emerald-600 uppercase font-semibold">Present Today</p>
            <p className="text-lg font-bold text-emerald-800 mt-0.5">{presentCount}</p>
          </div>
          <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        </div>

        {/* Absent Today */}
        <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[10px] text-rose-600 uppercase font-semibold">Absent Today</p>
            <p className="text-lg font-bold text-rose-800 mt-0.5">{absentCount}</p>
          </div>
          <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
            <XCircle className="w-4 h-4" />
          </div>
        </div>

        {/* Attendance % */}
        <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[10px] text-slate-400 uppercase font-semibold">Attendance</p>
            <p className="text-lg font-bold text-emerald-600 mt-0.5">82.4%</p>
          </div>
          <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <Check className="w-4 h-4" />
          </div>
        </div>

        {/* Required */}
        <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[10px] text-purple-600 uppercase font-semibold">Required</p>
            <p className="text-lg font-bold text-purple-800 mt-0.5">75%</p>
          </div>
          <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* Date & Lecture Type Picker Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          {/* Select Date */}
          <div>
            <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Select Date</span>
            <div className="relative">
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold text-slate-800 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {/* Lecture Type */}
          <div>
            <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Lecture Type</span>
            <select
              value={lectureType}
              onChange={(e: any) => setLectureType(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold text-slate-800 bg-white"
            >
              <option value="Theory">Theory</option>
              <option value="Lab">Lab</option>
              <option value="Tutorial">Tutorial</option>
              <option value="Other">Other</option>
            </select>
          </div>

          {/* Bulk Actions */}
          <div>
            <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Bulk Actions</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => markAll('PRESENT')}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold border border-emerald-200 flex items-center gap-1"
              >
                <Check className="w-3 h-3" /> Mark Present
              </button>
              <button
                type="button"
                onClick={() => markAll('ABSENT')}
                className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold border border-rose-200 flex items-center gap-1"
              >
                <X className="w-3 h-3" /> Mark Absent
              </button>
              <button
                type="button"
                onClick={() => markAll('LEAVE')}
                className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold border border-blue-200 flex items-center gap-1"
              >
                <Clock className="w-3 h-3" /> Mark Leave
              </button>
            </div>
          </div>
        </div>

        {/* Submit Attendance Button */}
        <div className="pt-3 sm:pt-0">
          <button
            onClick={handleSubmitAttendance}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold flex items-center gap-2 shadow-md shadow-blue-500/20 transition-all"
          >
            <Send className="w-4 h-4" /> Submit Attendance
          </button>
        </div>
      </div>

      {/* Main Two Column Area */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Left 2 Columns: Student Table */}
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            
            {/* Table Filter Header */}
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by roll no or name..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-800 placeholder-slate-400 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 text-xs">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 font-medium bg-white"
                >
                  <option value="ALL">All Status</option>
                  <option value="PRESENT">Present</option>
                  <option value="ABSENT">Absent</option>
                  <option value="LEAVE">Leave</option>
                </select>
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
              <table className="erp-table">
                <thead>
                  <tr>
                    <th className="w-10">
                      <input
                        type="checkbox"
                        checked={selectedRows.length === students.length && students.length > 0}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedRows(students.map(s => s.studentId));
                          else setSelectedRows([]);
                        }}
                        className="rounded border-slate-300 text-blue-600"
                      />
                    </th>
                    <th>Roll No</th>
                    <th>Student Name</th>
                    <th>Current %</th>
                    <th>Today's Status</th>
                    <th>Total</th>
                    <th>Present</th>
                    <th>Absent</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStudents.map((st) => (
                    <tr key={st.studentId}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedRows.includes(st.studentId)}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedRows([...selectedRows, st.studentId]);
                            else setSelectedRows(selectedRows.filter(id => id !== st.studentId));
                          }}
                          className="rounded border-slate-300 text-blue-600"
                        />
                      </td>
                      <td className="font-mono text-xs font-bold text-slate-800">{st.rollNumber}</td>
                      <td>
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center shrink-0">
                            {st.studentName.charAt(0)}
                          </div>
                          <span className="font-semibold text-slate-900 text-xs">{st.studentName}</span>
                        </div>
                      </td>
                      <td>
                        <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                          st.currentAttendancePct >= 75
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}>
                          {st.currentAttendancePct}%
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => toggleStudentStatus(st.studentId)}
                          className="cursor-pointer"
                        >
                          <span className={`px-2.5 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1 ${
                            st.todayStatus === 'PRESENT'
                              ? 'bg-emerald-100 text-emerald-800'
                              : st.todayStatus === 'ABSENT'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-blue-100 text-blue-800'
                          }`}>
                            {st.todayStatus === 'PRESENT' ? 'Present' : st.todayStatus === 'ABSENT' ? 'Absent' : 'Leave'}
                          </span>
                        </button>
                      </td>
                      <td className="text-xs font-semibold text-slate-600">{st.totalClasses || 100}</td>
                      <td className="text-xs font-semibold text-emerald-600">{st.presentClasses}</td>
                      <td className="text-xs font-semibold text-rose-600">{st.absentClasses}</td>
                      <td>
                        <div className="flex items-center gap-1 text-slate-400">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRecord({
                                id: st.studentId, // dummy fallback id
                                studentId: st.studentId,
                                studentName: st.studentName,
                                rollNumber: st.rollNumber,
                                currentAttendancePct: st.currentAttendancePct,
                                status: st.todayStatus
                              });
                              setEditStatus(st.todayStatus);
                              setEditReason('');
                            }}
                            className="p-1 hover:text-blue-600 hover:bg-slate-100 rounded"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-3 border-t border-slate-100 bg-slate-50 flex items-center justify-between text-xs text-slate-500">
              <span>Showing {filteredStudents.length} of {students.length} students</span>
              <span className="text-[11px] text-slate-400">Click any student status pill to toggle Present / Absent / Leave</span>
            </div>
          </div>
        </div>

        {/* Right Rail: Summary Cards & Quick Actions */}
        <div className="space-y-6">
          
          {/* Today's Attendance Summary Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
            <h3 className="text-sm font-bold text-slate-900 mb-1">Today's Attendance Summary</h3>
            <p className="text-xs text-slate-400 mb-4">{selectedDate} ({lectureType})</p>

            <DonutChart
              data={donutData}
              centerLabel={`${todayPct}%`}
              centerSublabel={`${presentCount}/${totalCount} Present`}
              height={170}
            />

            <div className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-xs">
              <div className="flex justify-between items-center">
                <span className="flex items-center gap-2 text-slate-600">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span> Present
                </span>
                <span className="font-bold text-slate-900">{presentCount}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="flex items-center gap-2 text-slate-600">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500"></span> Absent
                </span>
                <span className="font-bold text-slate-900">{absentCount}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="flex items-center gap-2 text-slate-600">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-500"></span> Leave
                </span>
                <span className="font-bold text-slate-900">{leaveCount}</span>
              </div>
            </div>
          </div>

          {/* Section Wise Attendance Progress */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Section Wise Attendance (DBMS)</h3>
            <div className="space-y-2.5 text-xs">
              <div>
                <div className="flex justify-between text-slate-600 font-semibold mb-1">
                  <span>Overall</span>
                  <span className="text-slate-900">82.4%</span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2">
                  <div className="bg-emerald-500 h-2 rounded-full" style={{ width: '82.4%' }}></div>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-slate-600 font-semibold mb-1">
                  <span>Section A</span>
                  <span className="text-slate-900">86.7%</span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2">
                  <div className="bg-emerald-500 h-2 rounded-full" style={{ width: '86.7%' }}></div>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-slate-600 font-semibold mb-1">
                  <span>Section B</span>
                  <span className="text-slate-900">78.2%</span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2">
                  <div className="bg-blue-600 h-2 rounded-full" style={{ width: '78.2%' }}></div>
                </div>
              </div>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Quick Actions</h3>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                onClick={() => setShowUploadModal(true)}
                className="p-3 rounded-xl border border-slate-100 bg-slate-50 hover:bg-emerald-50 text-left transition-colors"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 mb-1" />
                <p className="font-bold text-slate-800">Upload Excel</p>
                <p className="text-[10px] text-slate-400">Bulk attendance</p>
              </button>

              <button
                onClick={() => api.excel.downloadTemplate('attendance')}
                className="p-3 rounded-xl border border-slate-100 bg-slate-50 hover:bg-blue-50 text-left transition-colors"
              >
                <Download className="w-4 h-4 text-blue-600 mb-1" />
                <p className="font-bold text-slate-800">Download Report</p>
                <p className="text-[10px] text-slate-400">Section-wise .xlsx</p>
              </button>
            </div>
          </div>

        </div>

      </div>

      {/* Bottom Area: Recent Records & Attendance Trend Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* Recent Attendance Records */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900">Recent Attendance Records</h3>
            <span className="text-xs text-blue-600 font-semibold cursor-pointer">View All</span>
          </div>

          <div className="overflow-x-auto">
            <table className="erp-table text-xs">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Present</th>
                  <th>Absent</th>
                  <th>Leave</th>
                  <th>Taken By</th>
                </tr>
              </thead>
              <tbody>
                {history.slice(0, 5).map((h) => (
                  <tr key={h.id}>
                    <td className="font-mono text-xs font-semibold text-slate-800">{h.date}</td>
                    <td>{h.lecture_type}</td>
                    <td className="font-bold text-emerald-600">{h.present_count}</td>
                    <td className="font-bold text-rose-600">{h.absent_count}</td>
                    <td className="font-semibold text-blue-600">{h.leave_count}</td>
                    <td className="text-slate-500">{h.taken_by_name || 'Prof. Neha Jain'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Attendance Trend Chart (Matches screenshot) */}
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
          <AttendanceTrendChart currentPct={86.7} currentDate={selectedDate} />
        </div>

      </div>

      {/* Excel Upload Modal */}
      <ExcelUploadModal
        isOpen={showUploadModal}
        onClose={() => setShowUploadModal(false)}
        type="attendance"
        onSuccess={() => fetchAttendanceData()}
      />

      {/* Edit Attendance Record Modal (Matches screenshot) */}
      {editingRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg p-6 animate-fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <h3 className="text-sm font-bold text-slate-900">Edit Attendance Record</h3>
              <button onClick={() => setEditingRecord(null)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80 flex items-center justify-between">
                <div>
                  <p className="font-bold text-slate-900">{editingRecord.rollNumber} - {editingRecord.studentName}</p>
                  <p className="text-slate-500">Section A • DBMS (BCS301)</p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] text-slate-400">Current Standing</p>
                  <p className="font-bold text-emerald-600">{editingRecord.currentAttendancePct}%</p>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Select Date</label>
                <input
                  type="date"
                  value={selectedDate}
                  readOnly
                  className="w-full px-3 py-2 border rounded-xl bg-slate-50 font-mono text-slate-600"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                  className="w-full px-3 py-2 border rounded-xl bg-white font-semibold"
                >
                  <option value="PRESENT">Present</option>
                  <option value="ABSENT">Absent</option>
                  <option value="LEAVE">Leave</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Remarks / Justification (Logged to Audit)</label>
                <input
                  type="text"
                  placeholder="e.g. Student provided medical certificate for absence"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  className="w-full px-3 py-2 border rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="px-4 py-2 border rounded-xl font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold shadow-xs"
                >
                  Update Attendance
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

export default ProfessorAttendance;
