import React, { useEffect, useState } from 'react';
import {
  AlertTriangle, BookOpen, CheckCircle2, Loader2, Plus, ShieldCheck,
  UserCheck, Users, X
} from 'lucide-react';
import { api } from '../../api/client';

interface SubjectOption {
  id: string;
  code: string;
  name: string;
  credits: number;
}

interface SectionOption {
  id: string;
  name: string;
}

interface OptionsResponse {
  subjects: SubjectOption[];
  sections: SectionOption[];
  department: { id: string; code: string; name: string } | null;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export const RegisterFacultyModal: React.FC<Props> = ({ isOpen, onClose, onSuccess }) => {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<OptionsResponse | null>(null);

  // Form State
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [password, setPassword] = useState('');
  const [designation, setDesignation] = useState('Assistant Professor');

  // Roles
  const [isFaculty, setIsFaculty] = useState(true);
  const [isTg, setIsTg] = useState(false);

  // Faculty Subject & Section mapping: subjectId -> Set of sectionIds
  const [selectedSubjects, setSelectedSubjects] = useState<Record<string, string[]>>({});

  // TG Allocation: sectionId -> range_type ('FULL' | 'FIRST_HALF' | 'SECOND_HALF')
  const [tgSectionId, setTgSectionId] = useState<string>('');
  const [tgRangeType, setTgRangeType] = useState<'FULL' | 'FIRST_HALF' | 'SECOND_HALF'>('FULL');

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setLoading(true);
    api.get<OptionsResponse>('/api/hod/faculty/options')
      .then((res) => {
        setOptions(res);
        if (res.sections.length > 0) {
          setTgSectionId(res.sections[0].id);
        }
      })
      .catch((err: any) => setError(err?.message || 'Could not load registration options.'))
      .finally(() => setLoading(false));
  }, [isOpen]);

  if (!isOpen) return null;

  const toggleSubjectSection = (subjectId: string, sectionId: string) => {
    setSelectedSubjects((prev) => {
      const current = prev[subjectId] || [];
      const next = current.includes(sectionId)
        ? current.filter((s) => s !== sectionId)
        : [...current, sectionId];
      if (next.length === 0) {
        const copy = { ...prev };
        delete copy[subjectId];
        return copy;
      }
      return { ...prev, [subjectId]: next };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!fullName.trim() || !email.trim() || !employeeId.trim()) {
      setError('Please provide Full Name, Email, and Employee ID.');
      return;
    }
    if (!isFaculty && !isTg) {
      setError('Please select at least one role: Subject Faculty or Teacher Guardian (TG).');
      return;
    }

    const faculty_subjects = Object.entries(selectedSubjects).map(([subject_id, section_ids]) => ({
      subject_id,
      section_ids,
    }));

    if (isFaculty && faculty_subjects.length === 0) {
      setError('Please allocate at least one subject and section for the faculty role.');
      return;
    }

    const tg_assignments = isTg && tgSectionId
      ? [{ section_id: tgSectionId, range_type: tgRangeType }]
      : [];

    setSubmitting(true);
    try {
      await api.post('/api/hod/faculty/register', {
        full_name: fullName.trim(),
        email: email.trim(),
        username: username.trim() || undefined,
        employee_id: employeeId.trim(),
        password: password.trim() || undefined,
        designation,
        is_faculty: isFaculty,
        is_tg: isTg,
        faculty_subjects,
        tg_assignments,
      });
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to register faculty member.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-2xl overflow-hidden my-8">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-xs">
              <UserCheck size={18} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Register Faculty / Teacher Guardian</h2>
              <p className="text-[11px] text-slate-500">Add a faculty member with dual roles, subjects, and TG section authority.</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-3 text-xs">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
              <Loader2 size={24} className="animate-spin text-blue-600" />
              <span>Loading department curriculum & sections…</span>
            </div>
          ) : (
            <>
              {/* Basic Information */}
              <div>
                <div className="text-[11px] font-semibold text-slate-800 uppercase tracking-wider mb-2.5">
                  1. Member Details
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-600 font-medium mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Prof. Ruchi Jain"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-600 font-medium mb-1">Employee ID *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. EMP-502"
                      value={employeeId}
                      onChange={(e) => setEmployeeId(e.target.value)}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-600 font-medium mb-1">Institutional Email *</label>
                    <input
                      type="email"
                      required
                      placeholder="e.g. ruchi.jain@sistec.ac.in"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-600 font-medium mb-1">Designation</label>
                    <select
                      value={designation}
                      onChange={(e) => setDesignation(e.target.value)}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 bg-white"
                    >
                      <option value="Assistant Professor">Assistant Professor</option>
                      <option value="Associate Professor">Associate Professor</option>
                      <option value="Professor">Professor</option>
                      <option value="HOD">Head of Department</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Role Selection (Dual Role Enabled) */}
              <div className="pt-2 border-t border-slate-100">
                <div className="text-[11px] font-semibold text-slate-800 uppercase tracking-wider mb-2.5">
                  2. Role Allocation (Dual Role Supported)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                    isFaculty ? 'border-blue-500 bg-blue-50/40 text-blue-900' : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}>
                    <input
                      type="checkbox"
                      checked={isFaculty}
                      onChange={(e) => setIsFaculty(e.target.checked)}
                      className="mt-0.5 rounded text-blue-600 focus:ring-blue-500 h-4 w-4"
                    />
                    <div>
                      <div className="text-xs font-semibold flex items-center gap-1.5">
                        <BookOpen size={14} className={isFaculty ? 'text-blue-600' : 'text-slate-400'} />
                        Subject Faculty
                      </div>
                      <p className="text-[10px] text-slate-500 mt-0.5">Teaches theory/lab subjects, enters MST marks & assignments.</p>
                    </div>
                  </label>

                  <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                    isTg ? 'border-indigo-500 bg-indigo-50/40 text-indigo-900' : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}>
                    <input
                      type="checkbox"
                      checked={isTg}
                      onChange={(e) => setIsTg(e.target.checked)}
                      className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                    />
                    <div>
                      <div className="text-xs font-semibold flex items-center gap-1.5">
                        <Users size={14} className={isTg ? 'text-indigo-600' : 'text-slate-400'} />
                        Teacher Guardian (TG)
                      </div>
                      <p className="text-[10px] text-slate-500 mt-0.5">Oversees student attendance, dues & forwards clearance to HOD.</p>
                    </div>
                  </label>
                </div>
              </div>

              {/* Subject & Section Teaching Assignment (if isFaculty) */}
              {isFaculty && options && (
                <div className="pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between mb-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 uppercase tracking-wider">
                      3. Subject & Section Teaching Load
                    </div>
                    <span className="text-[10px] text-slate-400">Select which sections this faculty teaches</span>
                  </div>

                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {options.subjects.map((subj) => {
                      const assigned = selectedSubjects[subj.id] || [];
                      return (
                        <div key={subj.id} className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="text-xs font-bold text-slate-900">{subj.code}</span>
                            <span className="text-xs text-slate-600 ml-2">{subj.name}</span>
                            <span className="text-[10px] text-slate-400 ml-1.5">({subj.credits} Credits)</span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {options.sections.map((sec) => {
                              const isChecked = assigned.includes(sec.id);
                              return (
                                <button
                                  type="button"
                                  key={sec.id}
                                  onClick={() => toggleSubjectSection(subj.id, sec.id)}
                                  className={`text-[11px] px-2.5 py-1 rounded-lg font-medium transition-colors border ${
                                    isChecked
                                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                                  }`}
                                >
                                  Sec {sec.name} {isChecked ? '✓' : ''}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TG Section Allocation (if isTg) */}
              {isTg && options && (
                <div className="pt-2 border-t border-slate-100">
                  <div className="text-[11px] font-semibold text-slate-800 uppercase tracking-wider mb-2.5">
                    4. Teacher Guardian (TG) Allocation Scope
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block text-slate-600 font-medium mb-1">Target Section</label>
                      <select
                        value={tgSectionId}
                        onChange={(e) => setTgSectionId(e.target.value)}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      >
                        {options.sections.map((sec) => (
                          <option key={sec.id} value={sec.id}>
                            Section {sec.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-600 font-medium mb-1">Batch / Roll Range</label>
                      <select
                        value={tgRangeType}
                        onChange={(e) => setTgRangeType(e.target.value as any)}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      >
                        <option value="FULL">Entire Section (All Students)</option>
                        <option value="FIRST_HALF">First Half (e.g. S.No 1 - 40)</option>
                        <option value="SECOND_HALF">Second Half (e.g. S.No 41 - 79)</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Modal Footer */}
          <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || loading}
              className="px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Registering…
                </>
              ) : (
                <>
                  <UserCheck size={14} /> Complete Registration
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
