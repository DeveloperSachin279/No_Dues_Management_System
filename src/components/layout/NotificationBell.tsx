import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, Bell, BellOff, CheckCheck, CheckCircle2, Info, Loader2,
  Send, ShieldX, XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

/* Phase 10 header bell.
 * Polls the real /api/notifications/unread-count endpoint every 30s, shows the
 * latest rows from the real inbox and marks read through the same user-scoped
 * API as the full page. No notification copy is generated in the browser. */

export interface NotificationRow {
  id: string;
  title: string;
  message: string;
  kind: string;
  entity_ref: Record<string, any> | null;
  is_read: boolean;
  created_at: string;
}

const KIND_META: Record<string, { label: string; badge: string; icon: React.ElementType }> = {
  ACTION_REQUIRED: { label: 'Action required', badge: 'bg-amber-50 text-amber-800 border-amber-200', icon: AlertTriangle },
  VERIFIED: { label: 'Verified', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: CheckCircle2 },
  FORWARDED: { label: 'Forwarded', badge: 'bg-blue-50 text-blue-700 border-blue-200', icon: Send },
  APPROVED: { label: 'Approved', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: CheckCircle2 },
  REJECTED: { label: 'Rejected', badge: 'bg-rose-50 text-rose-700 border-rose-200', icon: XCircle },
  BLOCKED: { label: 'Blocked', badge: 'bg-rose-100 text-rose-800 border-rose-300', icon: ShieldX },
  INFO: { label: 'Info', badge: 'bg-slate-100 text-slate-600 border-slate-200', icon: Info },
};

export function notificationKindMeta(kind: string) {
  return KIND_META[kind] ?? KIND_META.INFO;
}

export function relativeTime(value: string): string {
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return '—';
  const seconds = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/** Only follow internal app routes stored by the workflow service. */
export function safeUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  if (!url.startsWith('/') || url.startsWith('//')) return null;
  return url;
}

/** Resolve notification target URL with studentId / subjectCode deep-link params so drawers auto-open. */
export function resolveNotificationUrl(row: NotificationRow, userId?: string | null): string | null {
  const rawBase = safeUrl(row.entity_ref?.url);
  if (!rawBase) return null;

  const [pathOnly, existingQuery] = rawBase.split('?');
  const path = pathOnly === '/tg/students' && userId === 'dbae1865-367c-49ab-a684-10c31d40965a' ? '/tg/sem7' : pathOnly;
  const params = new URLSearchParams(existingQuery ?? '');

  const studentId = typeof row.entity_ref?.student_id === 'string' ? row.entity_ref.student_id.trim() : '';
  if (studentId && (path === '/hod/students' || path === '/tg/students' || path === '/tg/sem7')) {
    params.set('studentId', studentId);
  }

  const subjectCode = typeof row.entity_ref?.subject_code === 'string' ? row.entity_ref.subject_code.trim() : '';
  if (subjectCode && path === '/student') {
    params.set('subjectCode', subjectCode);
  }

  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export const NotificationBell: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [rows, setRows] = useState<NotificationRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const consecutiveErrorsRef = useRef(0);

  const refreshCount = useCallback(async () => {
    // If the browser is offline or tab is hidden, skip background poll
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    try {
      const res = await api.get<{ unread_count: number }>('/api/notifications/unread-count');
      setUnread(Number(res.unread_count) || 0);
      consecutiveErrorsRef.current = 0; // Reset error count on successful heartbeat
    } catch {
      // Header polling must never break workspace; increment error counter for exponential back-off
      consecutiveErrorsRef.current += 1;
    }
  }, []);

  useEffect(() => {
    void refreshCount();

    // Dynamic timer: If backend is unreachable, back-off polling to avoid console spam
    const intervalId = window.setInterval(() => {
      // If 3 or more consecutive errors, back off to 2 minutes
      if (consecutiveErrorsRef.current >= 3 && Math.random() > 0.25) {
        return;
      }
      void refreshCount();
    }, 30_000);

    const onOnlineOrFocus = () => {
      consecutiveErrorsRef.current = 0;
      void refreshCount();
    };

    window.addEventListener('online', onOnlineOrFocus);
    window.addEventListener('focus', onOnlineOrFocus);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', onOnlineOrFocus);
      window.removeEventListener('focus', onOnlineOrFocus);
    };
  }, [refreshCount]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const loadLatest = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ notifications: NotificationRow[]; unread_count: number }>(
        '/api/notifications?limit=6'
      );
      setRows(res.notifications);
      setUnread(Number(res.unread_count) || 0);
    } catch (err: any) {
      setError(err?.message || 'Could not load notifications.');
    } finally {
      setLoading(false);
    }
  }, []);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void loadLatest();
  };

  const markOne = async (row: NotificationRow) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ notification: NotificationRow; unread_count: number }>(
        `/api/notifications/${row.id}/read`
      );
      setRows((prev) => prev?.map((n) => (n.id === row.id ? res.notification : n)) ?? null);
      setUnread(Number(res.unread_count) || 0);
      const url = resolveNotificationUrl(row, user?.id);
      if (url) {
        setOpen(false);
        navigate(url);
      }
    } catch (err: any) {
      setError(err?.message || 'Could not mark the notification as read.');
    } finally {
      setBusy(false);
    }
  };

  const markAll = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/notifications/read-all');
      setRows((prev) => prev?.map((n) => ({ ...n, is_read: true })) ?? null);
      setUnread(0);
    } catch (err: any) {
      setError(err?.message || 'Could not mark all notifications as read.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={toggle}
        className="relative w-9 h-9 rounded-full border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-600"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
      >
        <Bell size={17} />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-semibold flex items-center justify-center">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[360px] max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-xl shadow-lg z-40 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-slate-900">Notifications</div>
              <div className="text-[10px] text-slate-500">
                {unread === 0 ? 'No unread notifications' : `${unread} unread`}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void markAll()}
              disabled={busy || unread === 0}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-900 disabled:text-slate-300"
            >
              <CheckCheck size={13} /> Mark all read
            </button>
          </div>

          {error && (
            <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-[11px] text-rose-800">
              {error}
            </div>
          )}

          <div className="max-h-[320px] overflow-y-auto">
            {loading && !rows ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-500">
                <Loader2 size={14} className="animate-spin" /> Loading notifications…
              </div>
            ) : !rows || rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-slate-400">
                <BellOff size={22} />
                <span className="text-xs">Your inbox is empty.</span>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {rows.map((row) => {
                  const meta = notificationKindMeta(row.kind);
                  const Icon = meta.icon;
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => void markOne(row)}
                        disabled={busy}
                        className={`w-full text-left px-4 py-3 hover:bg-slate-50 disabled:opacity-70 ${
                          row.is_read ? '' : 'bg-blue-50/40'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <div className={`mt-0.5 w-6 h-6 rounded-full border flex items-center justify-center shrink-0 ${meta.badge}`}>
                            <Icon size={13} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <span className={`text-xs ${row.is_read ? 'font-medium text-slate-700' : 'font-semibold text-slate-900'}`}>
                                {row.title}
                              </span>
                              <span className="text-[10px] text-slate-400 whitespace-nowrap">{relativeTime(row.created_at)}</span>
                            </div>
                            <p className="text-[11px] text-slate-500 leading-snug mt-0.5 line-clamp-2">{row.message}</p>
                            <div className="mt-1 flex items-center gap-2">
                              <span className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[9px] font-medium ${meta.badge}`}>
                                {meta.label}
                              </span>
                              {!row.is_read && <span className="w-1.5 h-1.5 rounded-full bg-blue-600" title="Unread" />}
                            </div>
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <button
            type="button"
            onClick={() => { setOpen(false); navigate('/notifications'); }}
            className="w-full px-4 py-2.5 border-t border-slate-200 text-xs font-medium text-blue-700 hover:bg-blue-50"
          >
            View all notifications
          </button>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
