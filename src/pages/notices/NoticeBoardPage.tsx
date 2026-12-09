import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock, ExternalLink, Link2, Loader2, Megaphone, Pin, Plus,
  RefreshCw, Trash2, X,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

type NoticeCategory = 'GENERAL' | 'EVENT' | 'DEADLINE' | 'EXAM';

interface DepartmentNotice {
  id: string;
  title: string;
  body: string;
  link_url: string | null;
  link_label: string | null;
  category: NoticeCategory;
  target_semester: 5 | 7 | null;
  is_pinned: boolean;
  posted_by: string;
  posted_by_role: string;
  posted_by_name: string;
  created_at: string;
}

interface NoticesResponse {
  notices: DepartmentNotice[];
  can_post: boolean;
  student_semester: number | null;
}

const CATEGORY_META: Record<NoticeCategory, { label: string; cls: string }> = {
  GENERAL: { label: 'Notice', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  EVENT: { label: 'Event', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  DEADLINE: { label: 'Deadline', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  EXAM: { label: 'Exam / PUA', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
};

const URL_SPLIT_RE = /(https?:\/\/[^\s<>"']+)/gi;

function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Renders plain text while converting any http(s) URLs into safe clickable links. */
function renderTextWithLinks(text: string): React.ReactNode {
  const parts = text.split(URL_SPLIT_RE);
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      const trailingMatch = /[.,;!?)]+$/.exec(part);
      const cleanUrl = trailingMatch ? part.slice(0, -trailingMatch[0].length) : part;
      const trailing = trailingMatch ? trailingMatch[0] : '';
      if (isSafeHttpUrl(cleanUrl)) {
        return (
          <React.Fragment key={idx}>
            <a
              href={cleanUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 hover:text-blue-700 underline underline-offset-2 break-all inline-flex items-center gap-0.5"
            >
              {cleanUrl}
              <ExternalLink size={12} className="inline shrink-0" />
            </a>
            {trailing}
          </React.Fragment>
        );
      }
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const NoticeBoardPage: React.FC = () => {
  const { user } = useAuth();
  const [data, setData] = useState<NoticesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [filterCat, setFilterCat] = useState<'ALL' | NoticeCategory>('ALL');
  const [error, setError] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);

  // Composer state (text-only + optional URL)
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<NoticeCategory>('GENERAL');
  const [targetSem, setTargetSem] = useState<'' | '5' | '7'>('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [isPinned, setIsPinned] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const isStaff = Boolean(user?.roles.some((r) => r === 'HOD' || r === 'FACULTY' || r === 'TG'));
  const isHod = Boolean(user?.roles.includes('HOD'));

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<NoticesResponse>('/api/notices');
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load notice board.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const filteredNotices = useMemo(() => {
    const list = data?.notices ?? [];
    if (filterCat === 'ALL') return list;
    return list.filter((n) => n.category === filterCat);
  }, [data, filterCat]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const roleHint = user?.roles.includes('HOD')
        ? 'HOD'
        : user?.roles.includes('FACULTY')
          ? 'FACULTY'
          : 'TG';
      await api.post('/api/notices', {
        title: title.trim(),
        body: body.trim(),
        category,
        target_semester: targetSem ? Number(targetSem) : null,
        link_url: linkUrl.trim() || null,
        link_label: linkLabel.trim() || null,
        is_pinned: isPinned,
        posted_role_hint: roleHint,
      });
      setTitle('');
      setBody('');
      setCategory('GENERAL');
      setTargetSem('');
      setLinkUrl('');
      setLinkLabel('');
      setIsPinned(false);
      setComposerOpen(false);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not publish notice.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTogglePin = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      await api.patch(`/api/notices/${id}/pin`);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not update pin status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      await api.delete(`/api/notices/${id}`);
      setData((prev) => prev ? { ...prev, notices: prev.notices.filter((n) => n.id !== id) } : prev);
    } catch (err: any) {
      setError(err?.message || 'Could not delete notice.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <Megaphone size={20} />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">Department Notice Board</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Official text notices, event updates, and clickable registration/schedule links
              {data?.student_semester ? ` · Filtered for Semester ${data.student_semester}` : ''}.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          {isStaff && (
            <button
              type="button"
              onClick={() => setComposerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-sm transition-colors"
            >
              {composerOpen ? <X size={14} /> : <Plus size={14} />}
              {composerOpen ? 'Close' : 'Post Notice'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs font-medium">
          {error}
        </div>
      )}

      {/* Staff Notice Composer */}
      {isStaff && composerOpen && (
        <form onSubmit={handleCreate} className="bg-white border border-blue-200 rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Publish Text Notice</h2>
            <span className="text-[11px] text-slate-400">Text-only · URLs become clickable automatically</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Notice / Event Title *</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={150}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Last Date for No-Dues Submission / Hackathon Event Link"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as NoticeCategory)}
                  className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="GENERAL">Notice</option>
                  <option value="EVENT">Event</option>
                  <option value="DEADLINE">Deadline</option>
                  <option value="EXAM">Exam / PUA</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Semester</label>
                <select
                  value={targetSem}
                  onChange={(e) => setTargetSem(e.target.value as '' | '5' | '7')}
                  className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">All Sems</option>
                  <option value="5">Sem 5 Only</option>
                  <option value="7">Sem 7 Only</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Message Details *</label>
            <textarea
              required
              minLength={3}
              maxLength={2000}
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write details clearly. Any https:// link inside message or below will be clickable."
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Optional Event / Form Link (https://...)
              </label>
              <div className="relative">
                <Link2 size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="url"
                  maxLength={500}
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://forms.gle/... or event registration URL"
                  className="w-full pl-8 pr-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Link Button Text</label>
              <input
                type="text"
                maxLength={80}
                value={linkLabel}
                onChange={(e) => setLinkLabel(e.target.value)}
                placeholder="e.g. Register Now / Open Form"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isPinned}
                onChange={(e) => setIsPinned(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <Pin size={13} className="text-amber-600" />
              Pin this notice at the top
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl disabled:opacity-60"
            >
              {submitting && <Loader2 size={14} className="animate-spin" />}
              Publish Notice
            </button>
          </div>
        </form>
      )}

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(['ALL', 'GENERAL', 'EVENT', 'DEADLINE', 'EXAM'] as const).map((cat) => {
          const active = filterCat === cat;
          const label = cat === 'ALL' ? 'All Notices' : CATEGORY_META[cat].label;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setFilterCat(cat)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Notices Feed */}
      {loading && !data ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 flex items-center justify-center text-slate-500 text-xs gap-2">
          <Loader2 size={16} className="animate-spin text-blue-600" /> Loading notices…
        </div>
      ) : filteredNotices.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
          <Megaphone size={28} className="mx-auto text-slate-300 mb-2" />
          <p className="text-sm font-medium text-slate-700">No notices posted yet</p>
          <p className="text-xs text-slate-500 mt-1">
            Important announcements, schedules, and event links from your department will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredNotices.map((item) => {
            const cat = CATEGORY_META[item.category] ?? CATEGORY_META.GENERAL;
            const canManage = isHod || item.posted_by === user?.id;
            return (
              <article
                key={item.id}
                className={`bg-white border rounded-2xl p-4 sm:p-5 transition-shadow hover:shadow-sm ${
                  item.is_pinned ? 'border-amber-300 bg-amber-50/20' : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.is_pinned && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                          <Pin size={10} /> Pinned
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${cat.cls}`}>
                        {cat.label}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600">
                        {item.target_semester ? `Sem ${item.target_semester}` : 'All Semesters'}
                      </span>
                    </div>

                    <h3 className="text-sm sm:text-base font-semibold text-slate-900">{item.title}</h3>
                    <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                      {renderTextWithLinks(item.body)}
                    </p>

                    {item.link_url && isSafeHttpUrl(item.link_url) && (
                      <div className="pt-1">
                        <a
                          href={item.link_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold transition-colors"
                        >
                          <ExternalLink size={13} />
                          {item.link_label || 'Open Attached Link'}
                        </a>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-slate-500">
                      <span>
                        Posted by <strong className="text-slate-700">{item.posted_by_name}</strong> ({item.posted_by_role})
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <CalendarClock size={12} /> {fmtDate(item.created_at)}
                      </span>
                    </div>
                  </div>

                  {canManage && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void handleTogglePin(item.id)}
                        title={item.is_pinned ? 'Unpin notice' : 'Pin notice'}
                        className={`p-2 rounded-lg border text-xs transition-colors ${
                          item.is_pinned
                            ? 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100'
                            : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        <Pin size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void handleDelete(item.id)}
                        title="Delete notice"
                        className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 transition-colors"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

