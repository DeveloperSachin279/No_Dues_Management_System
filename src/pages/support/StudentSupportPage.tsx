import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen, CheckCircle2, Clock, LifeBuoy, Loader2, RefreshCw, Send,
  Trash2, UserCheck,
} from 'lucide-react';
import { api } from '../../api/client';

interface SubjectOption {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  faculty_names: string | null;
}

interface SupportQuery {
  id: string;
  target_type: 'TG' | 'FACULTY';
  subject_id: string | null;
  subject_code: string | null;
  subject_name: string | null;
  topic: string;
  message: string;
  status: 'OPEN' | 'RESOLVED';
  reply_text: string | null;
  replied_at: string | null;
  responder_name: string | null;
  created_at: string;
}

interface StudentSupportPayload {
  tg_name: string | null;
  tg_assigned: boolean;
  subjects: SubjectOption[];
  queries: SupportQuery[];
  open_count: number;
  max_open: number;
}

const TG_TOPICS = ['Attendance', 'Fees / Dues', 'No Dues Form', 'PUA Assessment', 'Other'];
const FACULTY_TOPICS = ['Attendance', 'MST Marks', 'Assignments', 'Lab / Practical', 'Other'];

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export const StudentSupportPage: React.FC = () => {
  const [data, setData] = useState<StudentSupportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [targetType, setTargetType] = useState<'TG' | 'FACULTY'>('TG');
  const [subjectId, setSubjectId] = useState('');
  const [topic, setTopic] = useState('Attendance');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<StudentSupportPayload>('/api/support/student');
      setData(res);
      if (!subjectId && res.subjects.length > 0) {
        setSubjectId(res.subjects[0].subject_id);
      }
    } catch (err: any) {
      setError(err?.message || 'Could not load support queries.');
    } finally {
      setLoading(false);
    }
  }, [subjectId]);

  useEffect(() => { void load(); }, [load]);

  const handleTargetSwitch = (next: 'TG' | 'FACULTY') => {
    setTargetType(next);
    setTopic(next === 'TG' ? TG_TOPICS[0] : FACULTY_TOPICS[0]);
    setNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await api.post('/api/support/student', {
        target_type: targetType,
        subject_id: targetType === 'FACULTY' ? subjectId : null,
        topic: topic.trim(),
        message: message.trim(),
      });
      setMessage('');
      setNotice(
        targetType === 'TG'
          ? 'Your query was sent directly to your Teacher Guardian (TG).'
          : 'Your query was sent directly to the Subject Faculty.'
      );
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit query.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async (id: string) => {
    setDeletingId(id);
    setError(null);
    try {
      await api.delete(`/api/support/student/${id}`);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not withdraw query.');
    } finally {
      setDeletingId(null);
    }
  };

  const topicChoices = targetType === 'TG' ? TG_TOPICS : FACULTY_TOPICS;
  const openCount = data?.open_count ?? 0;
  const maxOpen = data?.max_open ?? 5;
  const limitReached = openCount >= maxOpen;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <LifeBuoy size={20} />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">Help &amp; Support</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Ask a quick text question directly to your <strong>TG</strong> or <strong>Subject Faculty</strong>. Queries stay separate per teacher.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-slate-600 bg-slate-100 px-3 py-1.5 rounded-xl">
            Open: {openCount} / {maxOpen}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs font-medium">
          {error}
        </div>
      )}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-xs font-medium">
          {notice}
        </div>
      )}

      {/* Simple Query Form */}
      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-2">1. Who do you want to ask?</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => handleTargetSwitch('TG')}
              className={`flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all ${
                targetType === 'TG'
                  ? 'border-blue-600 bg-blue-50/60 ring-1 ring-blue-600'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <UserCheck size={18} className={targetType === 'TG' ? 'text-blue-600 mt-0.5' : 'text-slate-400 mt-0.5'} />
              <div>
                <div className="text-sm font-semibold text-slate-900">Teacher Guardian (TG)</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {data?.tg_name ? data.tg_name : 'Overall attendance, fees, PUA, or No-Dues form'}
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={(data?.subjects.length ?? 0) === 0}
              onClick={() => handleTargetSwitch('FACULTY')}
              className={`flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all ${
                (data?.subjects.length ?? 0) === 0
                  ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                  : targetType === 'FACULTY'
                    ? 'border-blue-600 bg-blue-50/60 ring-1 ring-blue-600'
                    : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <BookOpen size={18} className={targetType === 'FACULTY' ? 'text-blue-600 mt-0.5' : 'text-slate-400 mt-0.5'} />
              <div>
                <div className="text-sm font-semibold text-slate-900">Subject Faculty</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {(data?.subjects.length ?? 0) === 0 && !loading
                    ? 'All queries handled by your TG above'
                    : 'MST marks, subject attendance, or assignments'}
                </div>
              </div>
            </button>
          </div>
        </div>

        {targetType === 'FACULTY' && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">2. Select Subject *</label>
            <select
              required
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {(data?.subjects ?? []).map((s) => (
                <option key={s.subject_id} value={s.subject_id}>
                  {s.subject_code} — {s.subject_name}
                  {s.faculty_names ? ` (${s.faculty_names})` : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Topic</label>
          <div className="flex flex-wrap gap-1.5">
            {topicChoices.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTopic(t)}
                className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                  topic === t
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-semibold text-slate-700">Your Question / Issue (Text only) *</label>
            <span className="text-[11px] text-slate-400">{message.length} / 600</span>
          </div>
          <textarea
            required
            minLength={5}
            maxLength={600}
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Write briefly & clearly (e.g. Sir/Ma'am, my MST-1 marks show 12 instead of 16 in the sheet)..."
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-400">
            Lightweight text-only mode · Max {maxOpen} open queries
          </span>
          <button
            type="submit"
            disabled={submitting || limitReached}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-sm disabled:opacity-50"
          >
            {submitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            {limitReached ? 'Open Limit Reached' : 'Send Query'}
          </button>
        </div>
      </form>

      {/* Previous Queries */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">My Queries</h2>
        {loading && !data ? (
          <div className="py-8 flex items-center justify-center text-xs text-slate-500 gap-2">
            <Loader2 size={15} className="animate-spin text-blue-600" /> Loading your queries…
          </div>
        ) : (data?.queries ?? []).length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">
            No help queries yet. Use the form above whenever you have a doubt for your TG or Subject Faculty.
          </p>
        ) : (
          <div className="space-y-3">
            {data!.queries.map((q) => (
              <div key={q.id} className="border border-slate-200 rounded-xl p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                      q.target_type === 'TG'
                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                        : 'bg-sky-50 text-sky-700 border-sky-200'
                    }`}>
                      {q.target_type === 'TG' ? 'To TG' : `To Faculty · ${q.subject_code || 'Subject'}`}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-700">
                      {q.topic}
                    </span>
                    {q.status === 'RESOLVED' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <CheckCircle2 size={11} /> Resolved
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                        <Clock size={11} /> Open
                      </span>
                    )}
                  </div>
                  {q.status === 'OPEN' && (
                    <button
                      type="button"
                      disabled={deletingId === q.id}
                      onClick={() => void handleWithdraw(q.id)}
                      title="Delete open query"
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>

                <p className="text-sm text-slate-800 whitespace-pre-wrap">{q.message}</p>
                <div className="text-[11px] text-slate-400">
                  Sent {fmtDate(q.created_at)}{q.responder_name ? ` · Assigned to ${q.responder_name}` : ''}
                </div>

                {q.reply_text && (
                  <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-1">
                    <div className="text-[11px] font-semibold text-emerald-800">
                      Reply from {q.responder_name || (q.target_type === 'TG' ? 'TG' : 'Faculty')} · {fmtDate(q.replied_at)}
                    </div>
                    <p className="text-sm text-slate-800 whitespace-pre-wrap">{q.reply_text}</p>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

