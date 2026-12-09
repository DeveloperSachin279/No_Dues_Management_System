import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2, Clock, LifeBuoy, Loader2, MessageSquareReply, RefreshCw, Send,
} from 'lucide-react';
import { api } from '../../api/client';

interface StaffQueryRow {
  id: string;
  target_type: 'TG' | 'FACULTY';
  subject_code?: string | null;
  subject_name?: string | null;
  topic: string;
  message: string;
  status: 'OPEN' | 'RESOLVED';
  reply_text: string | null;
  replied_at: string | null;
  replied_by_name?: string | null;
  created_at: string;
  student_id: string;
  enrollment_number: string;
  student_name: string;
  section_name: string | null;
  semester_number: number | null;
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export const StaffSupportPage: React.FC<{ mode: 'tg' | 'faculty' }> = ({ mode }) => {
  const [queries, setQueries] = useState<StaffQueryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'ALL' | 'OPEN' | 'RESOLVED'>('OPEN');
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const endpointBase = mode === 'tg' ? '/api/support/tg' : '/api/support/faculty';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ queries: StaffQueryRow[] }>(endpointBase);
      setQueries(res.queries ?? []);
    } catch (err: any) {
      setError(err?.message || 'Could not load student help queries.');
    } finally {
      setLoading(false);
    }
  }, [endpointBase]);

  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => {
    const open = queries.filter((q) => q.status === 'OPEN').length;
    const resolved = queries.length - open;
    return { all: queries.length, open, resolved };
  }, [queries]);

  const visible = useMemo(() => {
    if (filter === 'ALL') return queries;
    return queries.filter((q) => q.status === filter);
  }, [queries, filter]);

  const openReplyBox = (q: StaffQueryRow) => {
    setEditingId(q.id);
    setReplyDraft(q.reply_text || '');
  };

  const submitReply = async (q: StaffQueryRow, nextStatus: 'OPEN' | 'RESOLVED') => {
    if (replyDraft.trim().length < 2) {
      setError('Please enter at least 2 characters in your reply.');
      return;
    }
    setSavingId(q.id);
    setError(null);
    try {
      await api.post(`${endpointBase}/${q.id}/reply`, {
        reply_text: replyDraft.trim(),
        status: nextStatus,
      });
      setEditingId(null);
      setReplyDraft('');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to save reply.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <LifeBuoy size={20} />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {mode === 'tg' ? 'TG Student Help Desk' : 'Faculty Subject Help Desk'}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {mode === 'tg'
                ? 'Only queries sent directly to you as Teacher Guardian (kept separate from Faculty subject queries).'
                : 'Only subject-specific queries sent directly to you by your students (kept separate from TG queries).'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors self-start sm:self-auto"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs font-medium">
          {error}
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {([
          { id: 'OPEN', label: `Open (${counts.open})` },
          { id: 'RESOLVED', label: `Resolved (${counts.resolved})` },
          { id: 'ALL', label: `All (${counts.all})` },
        ] as const).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
              filter === tab.id
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading && queries.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 flex items-center justify-center text-xs text-slate-500 gap-2">
          <Loader2 size={15} className="animate-spin text-blue-600" /> Loading student queries…
        </div>
      ) : visible.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
          <LifeBuoy size={28} className="mx-auto text-slate-300 mb-2" />
          <p className="text-sm font-medium text-slate-700">
            {filter === 'OPEN' ? 'No pending open queries!' : 'No queries found in this view.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map((q) => {
            const isEditing = editingId === q.id;
            return (
              <div key={q.id} className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{q.student_name}</span>
                      <span className="text-xs font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                        {q.enrollment_number}
                      </span>
                      {q.semester_number && (
                        <span className="text-xs text-slate-500">
                          Sem {q.semester_number}{q.section_name ? ` · Sec ${q.section_name}` : ''}
                        </span>
                      )}
                      {mode === 'faculty' && q.subject_code && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                          {q.subject_code}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-700">
                        {q.topic}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {q.status === 'RESOLVED' ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <CheckCircle2 size={11} /> Resolved
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                        <Clock size={11} /> Open
                      </span>
                    )}
                  </div>
                </div>

                <p className="text-sm text-slate-800 whitespace-pre-wrap bg-slate-50 rounded-xl p-3 border border-slate-100">
                  {q.message}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>Asked on {fmtDate(q.created_at)}</span>
                  {!isEditing && (
                    <button
                      type="button"
                      onClick={() => openReplyBox(q)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold transition-colors"
                    >
                      <MessageSquareReply size={13} />
                      {q.reply_text ? 'Update Reply' : 'Reply & Resolve'}
                    </button>
                  )}
                </div>

                {q.reply_text && !isEditing && (
                  <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-1">
                    <div className="text-[11px] font-semibold text-emerald-800">
                      Your Reply ({q.replied_by_name || 'Staff'}) · {fmtDate(q.replied_at)}
                    </div>
                    <p className="text-sm text-slate-800 whitespace-pre-wrap">{q.reply_text}</p>
                  </div>
                )}

                {isEditing && (
                  <div className="border-t border-slate-100 pt-3 space-y-2.5">
                    <textarea
                      rows={2}
                      maxLength={600}
                      value={replyDraft}
                      onChange={(e) => setReplyDraft(e.target.value)}
                      placeholder="Write a clear short answer for the student..."
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => { setEditingId(null); setReplyDraft(''); }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-xl"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingId === q.id}
                        onClick={() => void submitReply(q, 'RESOLVED')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl disabled:opacity-50"
                      >
                        {savingId === q.id ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                        Send Reply &amp; Resolve
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

