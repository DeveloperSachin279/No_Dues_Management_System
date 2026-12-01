import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, Bell, BellOff, Check, CheckCheck, ChevronLeft, ChevronRight,
  Inbox, Loader2, RefreshCw,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import {
  NotificationRow, notificationKindMeta, relativeTime, resolveNotificationUrl,
} from '../../components/layout/NotificationBell';

/* Phase 10 notification inbox.
 * Every row comes from /api/notifications for the signed-in user only. Filters,
 * unread counts and pagination are server-driven; mark-read calls the same
 * user-scoped endpoint as the header bell. */

interface InboxResponse {
  notifications: NotificationRow[];
  unread_count: number;
  pagination: { page: number; limit: number; total: number; pages: number };
}

type Filter = 'all' | 'unread';

function fmtDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export const NotificationsPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState<InboxResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', String(pageSize));
      if (filter === 'unread') params.set('unread', 'true');
      setData(await api.get<InboxResponse>(`/api/notifications?${params.toString()}`));
    } catch (err: any) {
      setError(err?.message || 'Could not load your notifications.');
    } finally {
      setLoading(false);
    }
  }, [filter, page, pageSize]);

  useEffect(() => { void load(); }, [load]);

  const switchFilter = (next: Filter) => {
    if (next === filter) return;
    setFilter(next);
    setPage(1);
    setNotice(null);
  };

  const markOne = async (row: NotificationRow) => {
    setBusyId(row.id);
    setError(null);
    try {
      await api.post(`/api/notifications/${row.id}/read`);
      setData((prev) => {
        if (!prev) return prev;
        const unreadCount = Math.max(0, prev.unread_count - (row.is_read ? 0 : 1));
        if (filter === 'unread') {
          const notifications = prev.notifications.filter((n) => n.id !== row.id);
          const total = Math.max(0, prev.pagination.total - 1);
          return {
            notifications,
            unread_count: unreadCount,
            pagination: {
              ...prev.pagination,
              total,
              pages: total === 0 ? 0 : Math.ceil(total / prev.pagination.limit),
            },
          };
        }
        return {
          ...prev,
          unread_count: unreadCount,
          notifications: prev.notifications.map((n) => (n.id === row.id ? { ...n, is_read: true } : n)),
        };
      });
    } catch (err: any) {
      setError(err?.message || 'Could not mark the notification as read.');
    } finally {
      setBusyId(null);
    }
  };

  const markAll = async () => {
    setMarkingAll(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ updated: number }>('/api/notifications/read-all');
      setNotice(
        res.updated === 0
          ? 'Your inbox already had no unread notifications.'
          : `Marked ${res.updated} notification${res.updated === 1 ? '' : 's'} as read.`
      );
      setData((prev) => {
        if (!prev) return prev;
        if (filter === 'unread') {
          return {
            notifications: [],
            unread_count: 0,
            pagination: { ...prev.pagination, total: 0, pages: 0 },
          };
        }
        return {
          ...prev,
          unread_count: 0,
          notifications: prev.notifications.map((n) => ({ ...n, is_read: true })),
        };
      });
    } catch (err: any) {
      setError(err?.message || 'Could not mark all notifications as read.');
    } finally {
      setMarkingAll(false);
    }
  };

  const openEntity = async (row: NotificationRow) => {
    const url = resolveNotificationUrl(row, user?.id);
    if (!url) return;
    if (!row.is_read) {
      try {
        await api.post(`/api/notifications/${row.id}/read`);
      } catch {
        // Proceed with navigation even if read-sync fails transiently
      }
    }
    navigate(url);
  };

  const totalUnread = data?.unread_count ?? 0;
  const pages = Math.max(0, data?.pagination.pages ?? 0);

  const entitySummary = useMemo(() => (row: NotificationRow): string | null => {
    const ref = row.entity_ref;
    if (!ref) return null;
    const parts: string[] = [];
    if (typeof ref.enrollment_number === 'string') parts.push(ref.enrollment_number);
    if (typeof ref.subject_code === 'string') parts.push(ref.subject_code);
    if (typeof ref.record_type === 'string') parts.push(String(ref.record_type));
    if (typeof ref.stage === 'string') parts.push(String(ref.stage).replace(/_/g, ' ').toLowerCase());
    return parts.length > 0 ? parts.join(' · ') : null;
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <Bell size={20} className="text-blue-600" />
            Notifications
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Workflow events addressed to you · {totalUnread} unread
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void markAll()}
            disabled={markingAll || totalUnread === 0}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg px-3 py-2"
          >
            {markingAll ? <Loader2 size={14} className="animate-spin" /> : <CheckCheck size={14} />}
            Mark all read
          </button>
          <button
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-lg px-3 py-2 disabled:opacity-60"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-4 py-3 text-xs">
          <AlertTriangle size={15} className="mt-0.5" /> {error}
          <button className="ml-auto text-rose-500" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-4 py-3 text-xs">
          <Check size={15} className="mt-0.5" /> {notice}
          <button className="ml-auto text-emerald-500" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-px">
        <button
          onClick={() => switchFilter('all')}
          className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-t-lg border-b-2 ${
            filter === 'all'
              ? 'text-blue-700 border-blue-600 bg-blue-50/60'
              : 'text-slate-500 border-transparent hover:text-slate-800 hover:bg-slate-50'
          }`}
        >
          <Inbox size={14} /> All notifications
        </button>
        <button
          onClick={() => switchFilter('unread')}
          className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-t-lg border-b-2 ${
            filter === 'unread'
              ? 'text-blue-700 border-blue-600 bg-blue-50/60'
              : 'text-slate-500 border-transparent hover:text-slate-800 hover:bg-slate-50'
          }`}
        >
          <Bell size={14} /> Unread
          {totalUnread > 0 && (
            <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-semibold">
              {totalUnread > 99 ? '99+' : totalUnread}
            </span>
          )}
        </button>
        <span className="ml-auto text-[11px] text-slate-500 pb-1">
          {data ? `${data.pagination.total} notification${data.pagination.total === 1 ? '' : 's'}` : '—'}
        </span>
      </div>

      {!data ? (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-14 text-center text-sm text-slate-600">
          {loading ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 size={15} className="animate-spin" /> Loading your inbox…
            </span>
          ) : (
            'No notification data available.'
          )}
        </div>
      ) : data.notifications.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-14 flex flex-col items-center gap-2 text-slate-500">
          <BellOff size={26} className="text-slate-300" />
          <span className="text-sm font-medium text-slate-700">
            {filter === 'unread' ? 'No unread notifications' : 'Your inbox is empty'}
          </span>
          <span className="text-[11px]">
            {filter === 'unread'
              ? 'Switch to “All notifications” to see what you have already read.'
              : 'Notifications appear here when a real workflow event concerns you.'}
          </span>
        </div>
      ) : (
        <ul className="space-y-2">
          {data.notifications.map((row) => {
            const meta = notificationKindMeta(row.kind);
            const Icon = meta.icon;
            const summary = entitySummary(row);
            const url = resolveNotificationUrl(row, user?.id);
            return (
              <li
                key={row.id}
                onClick={url ? () => void openEntity(row) : undefined}
                className={`bg-white border rounded-xl px-4 py-3.5 transition-colors ${
                  row.is_read ? 'border-slate-200' : 'border-blue-200 bg-blue-50/20'
                } ${url ? 'cursor-pointer hover:border-blue-300 hover:bg-slate-50/70' : ''}`}
              >
                <div className="flex items-start gap-3">
                  <div className={`mt-0.5 w-8 h-8 rounded-full border flex items-center justify-center shrink-0 ${meta.badge}`}>
                    <Icon size={15} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <h2 className={`text-sm truncate ${row.is_read ? 'font-medium text-slate-800' : 'font-semibold text-slate-900'}`}>
                          {row.title}
                        </h2>
                        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9px] font-medium whitespace-nowrap ${meta.badge}`}>
                          {meta.label}
                        </span>
                        {!row.is_read && (
                          <span className="inline-flex items-center rounded-full bg-blue-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                            NEW
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-400 whitespace-nowrap" title={fmtDateTime(row.created_at)}>
                        {relativeTime(row.created_at)} · {fmtDateTime(row.created_at)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed mt-1">{row.message}</p>
                    {summary && (
                      <p className="text-[10px] text-slate-400 mt-1 font-mono">{summary}</p>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    {!row.is_read && (
                      <button
                        onClick={(e) => { e.stopPropagation(); void markOne(row); }}
                        disabled={busyId === row.id || markingAll}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-900 disabled:opacity-50"
                      >
                        {busyId === row.id ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                        Mark read
                      </button>
                    )}
                    {url && (
                      <button
                        onClick={(e) => { e.stopPropagation(); void openEntity(row); }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-md px-2 py-1"
                      >
                        Open
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {data && data.pagination.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-slate-500">
            Page {data.pagination.page} of {Math.max(1, pages)} ·{' '}
            {`${(data.pagination.page - 1) * data.pagination.limit + 1}–${Math.min(
              data.pagination.page * data.pagination.limit,
              data.pagination.total
            )} of ${data.pagination.total}`}
          </div>
          <div className="flex items-center gap-2">
            <select
              value={pageSize}
              onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
              className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
            >
              <option value={10}>10 / page</option>
              <option value={20}>20 / page</option>
              <option value={50}>50 / page</option>
            </select>
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={data.pagination.page <= 1 || loading}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg px-2.5 py-1.5"
            >
              <ChevronLeft size={13} /> Previous
            </button>
            <button
              onClick={() => setPage((p) => p + 1)}
              disabled={data.pagination.page >= pages || loading}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg px-2.5 py-1.5"
            >
              Next <ChevronRight size={13} />
            </button>
          </div>
        </div>
      )}

      <p className="text-[10px] text-slate-400">
        Notifications are written inside the same transaction as the workflow action that caused them, so a rolled-back
        action never leaves a notification. The actor is never notified of their own action. This page only ever reads
        the signed-in user's own inbox.
      </p>
    </div>
  );
};

export default NotificationsPage;
