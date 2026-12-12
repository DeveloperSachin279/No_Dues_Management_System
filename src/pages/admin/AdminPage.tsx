import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity, AlertTriangle, Bell, Check, ChevronLeft, ChevronRight,
  Database, FileSpreadsheet, KeyRound, Loader2, RefreshCw, Search, Send,
  Server, Settings, ShieldCheck, SlidersHorizontal, Trash2, UserCheck, UserX, Users, X,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { StatCard } from '../../components/common/StatCard';
import { AccountSecurityModal } from '../../components/common/AccountSecurityModal';

/* HOD administration — Phase 11.
 * Every value on this page comes from the real /api/admin/* endpoints. Account
 * status changes, password resets, broadcasts and retention purges are executed
 * server-side and audited; the browser never calculates a count or invents a
 * recipient list. Destructive actions require an explicit confirmation. */

type Tab = 'overview' | 'criteria' | 'users' | 'imports' | 'notifications';

interface CriteriaSnapshot {
  min_attendance_pct: number;
  rule_label: string;
  policy_name: string;
  min_mst_marks: number;
  max_mst_marks: number;
  required_assignments: number;
  assignment_completion_pct: number;
  updated_at: string | null;
  updated_by_name: string | null;
}

interface Pagination { page: number; limit: number; total: number; pages: number }

interface AdminUser {
  id: string;
  username: string;
  email: string | null;
  full_name: string;
  status: 'ACTIVE' | 'INACTIVE';
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
  roles: string[];
  employee_id: string | null;
  designation: string | null;
  enrollment_number: string | null;
  student_name: string | null;
  section_name: string | null;
}

interface UsersResponse {
  users: AdminUser[];
  pagination: Pagination;
  facets: { roles: Record<string, number>; statuses: Record<string, number> };
  filters: { q: string; role: string; status: string };
}

interface AdminImport {
  id: string;
  scope: string;
  status: string;
  original_filename: string;
  subject_code: string | null;
  subject_name: string | null;
  section_name: string | null;
  actor_name: string | null;
  actor_username: string | null;
  rows_total: number | null;
  rows_new: number | null;
  rows_changed: number | null;
  rows_unchanged: number | null;
  rows_invalid: number | null;
  rows_conflict: number | null;
  sheets_count: number | null;
  change_rows: number;
  created_at: string;
  completed_at: string | null;
}

interface ImportsResponse {
  imports: AdminImport[];
  pagination: Pagination;
  facets: { scopes: Record<string, number>; statuses: Record<string, number> };
  filters: { q: string; scope: string; status: string };
}

interface SettingRow {
  key: string;
  value: any;
  updated_at: string;
  updated_by: string | null;
  updated_by_name: string | null;
}

interface OverviewResponse {
  server: {
    status: string;
    environment: string;
    node_version: string;
    uptime_seconds: number;
    memory_rss_mb: number;
    time: string;
  };
  database: {
    ok: boolean;
    latency_ms: number;
    migrations_applied: number;
    migrations: Array<{ name: string; applied_at: string }>;
  };
  session: { id: string; session_name: string } | null;
  counts: {
    users: { total: number; active: number; inactive: number; by_role: Record<string, number> };
    students: number;
    subjects: number;
    faculty: number;
    sections: number;
    notifications: { total: number; unread: number };
    audit_rows: number;
  };
  imports: {
    total: number;
    last_24h: number;
    last_at: string | null;
    by_status: Record<string, number>;
  };
  workflow: { hod_stages: Record<string, number>; tg_stages: Record<string, number> };
  security?: {
    started_at: string;
    total_requests: number;
    status_2xx_3xx: number;
    status_401: number;
    status_403: number;
    status_429: number;
    status_5xx: number;
    bot_probes_blocked: number;
    invalid_requests_blocked: number;
    active_scanner_bans: number;
    recent_events: Array<{ ts: string; kind: string; ip: string; method: string; path: string; status: number }>;
  };
  criteria?: { min_attendance_pct: number };
  settings: SettingRow[];
  read_only_settings: string[];
  editable_settings: string[];
}

const ROLES = ['HOD', 'FACULTY', 'TG', 'STUDENT'] as const;
const SCOPES = ['FACULTY_SUBJECT', 'TG_OVERALL', 'HOD_STUDENTS', 'HOD_MASTER'] as const;
const IMPORT_STATUSES = [
  'PENDING', 'PARSING', 'AWAITING_MAPPING', 'AWAITING_CONFIRM',
  'PROCESSING', 'COMPLETED', 'FAILED', 'CONFLICT',
] as const;

function fmtDateTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function shortId(value: string): string {
  return value.slice(0, 8);
}

function humanise(value: string): string {
  return value.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

const STATUS_BADGE: Record<string, string> = {
  ACTIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  INACTIVE: 'bg-rose-50 text-rose-700 border-rose-200',
};

const IMPORT_BADGE: Record<string, string> = {
  COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  FAILED: 'bg-rose-50 text-rose-700 border-rose-200',
  CONFLICT: 'bg-amber-50 text-amber-800 border-amber-200',
  AWAITING_MAPPING: 'bg-amber-50 text-amber-800 border-amber-200',
  AWAITING_CONFIRM: 'bg-blue-50 text-blue-700 border-blue-200',
  PROCESSING: 'bg-blue-50 text-blue-700 border-blue-200',
  PARSING: 'bg-blue-50 text-blue-700 border-blue-200',
  PENDING: 'bg-slate-100 text-slate-600 border-slate-200',
};

const ROLE_BADGE: Record<string, string> = {
  HOD: 'bg-violet-50 text-violet-700 border-violet-200',
  FACULTY: 'bg-blue-50 text-blue-700 border-blue-200',
  TG: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  STUDENT: 'bg-slate-100 text-slate-600 border-slate-200',
};

const ErrorBanner: React.FC<{ message: string; onDismiss: () => void }> = ({ message, onDismiss }) => (
  <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-4 py-3 text-xs">
    <AlertTriangle size={15} className="mt-0.5 shrink-0" /> <span className="flex-1">{message}</span>
    <button type="button" onClick={onDismiss} aria-label="Dismiss error" className="text-rose-500">
      <X size={14} />
    </button>
  </div>
);

const NoticeBanner: React.FC<{ message: string; onDismiss: () => void }> = ({ message, onDismiss }) => (
  <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-4 py-3 text-xs">
    <Check size={15} className="mt-0.5 shrink-0" /> <span className="flex-1">{message}</span>
    <button type="button" onClick={onDismiss} aria-label="Dismiss notice" className="text-emerald-500">
      <X size={14} />
    </button>
  </div>
);

const RefreshButton: React.FC<{ loading: boolean; onClick: () => void }> = ({ loading, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={loading}
    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-lg px-3 py-2 disabled:opacity-60"
  >
    {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Refresh
  </button>
);

// ---------------------------------------------------------------- overview ---
const OverviewTab: React.FC = () => {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.get<OverviewResponse>('/api/admin/overview'));
    } catch (err: any) {
      setError(err?.message || 'Could not load the administration overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (!data) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-14 text-center text-sm text-slate-600">
        {loading ? (
          <span className="inline-flex items-center gap-2"><Loader2 size={15} className="animate-spin" /> Loading system overview…</span>
        ) : (
          <span className="inline-flex items-center gap-2 text-rose-700"><AlertTriangle size={15} /> {error || 'Overview unavailable.'}</span>
        )}
      </div>
    );
  }

  const c = data.counts;
  const stageRows = (map: Record<string, number>) =>
    Object.entries(map).sort(([a], [b]) => a.localeCompare(b));

  return (
    <div className="space-y-5">
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      <div className="flex justify-end"><RefreshButton loading={loading} onClick={() => void load()} /></div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard title="Users" value={c.users.total} subValue={`${c.users.active} active`} subValueColor="green"
          icon={<Users size={20} />} />
        <StatCard title="Students" value={c.students} subValue={`${c.sections} sections`} subValueColor="blue"
          icon={<UserCheck size={20} />} iconBg="bg-cyan-50" iconColor="text-cyan-600" />
        <StatCard title="Faculty" value={c.faculty} subValue={`${c.subjects} subjects`} subValueColor="slate"
          icon={<ShieldCheck size={20} />} iconBg="bg-violet-50" iconColor="text-violet-600" />
        <StatCard title="Audit rows" value={c.audit_rows} subValue={`${c.notifications.unread} unread notifications`}
          subValueColor={c.notifications.unread > 0 ? 'amber' : 'slate'} icon={<Activity size={20} />}
          iconBg="bg-amber-50" iconColor="text-amber-600" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <section className="bg-white border border-slate-200 rounded-xl">
          <header className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2"><Server size={15} /> Server &amp; database</h2>
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> {data.server.status}
            </span>
          </header>
          <dl className="divide-y divide-slate-100 text-xs">
            {[
              ['Environment', data.server.environment],
              ['Node', data.server.node_version],
              ['Uptime', `${Math.floor(data.server.uptime_seconds / 3600)}h ${Math.floor((data.server.uptime_seconds % 3600) / 60)}m`],
              ['Memory (RSS)', `${data.server.memory_rss_mb} MB`],
              ['Database latency', `${data.database.latency_ms} ms`],
              ['Migrations applied', String(data.database.migrations_applied)],
              ['Active session', data.session?.session_name ?? '—'],
              ['Server time', fmtDateTime(data.server.time)],
            ].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between px-4 py-2">
                <dt className="text-slate-500">{label}</dt>
                <dd className="font-medium text-slate-800 text-right">{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl">
          <header className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2"><Database size={15} /> Role distribution</h2>
          </header>
          <div className="p-4 space-y-3">
            {ROLES.map((role) => {
              const n = c.users.by_role[role] ?? 0;
              const pct = c.users.total === 0 ? 0 : Math.round((n / c.users.total) * 100);
              return (
                <div key={role}>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="font-medium text-slate-700">{role}</span>
                    <span className="text-slate-500">{n} users · {pct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full rounded-full bg-blue-500" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
            <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-lg bg-slate-50 px-3 py-2">
                <div className="text-slate-500">Inactive users</div>
                <div className="text-sm font-semibold text-slate-800">{c.users.inactive}</div>
              </div>
              <div className="rounded-lg bg-slate-50 px-3 py-2">
                <div className="text-slate-500">Notifications</div>
                <div className="text-sm font-semibold text-slate-800">{c.notifications.total}</div>
              </div>
            </div>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl">
          <header className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2"><FileSpreadsheet size={15} /> Excel imports</h2>
          </header>
          <div className="p-4 space-y-3">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-slate-50 px-2 py-2">
                <div className="text-[10px] text-slate-500">Total</div>
                <div className="text-sm font-semibold text-slate-800">{data.imports.total}</div>
              </div>
              <div className="rounded-lg bg-slate-50 px-2 py-2">
                <div className="text-[10px] text-slate-500">Last 24h</div>
                <div className="text-sm font-semibold text-slate-800">{data.imports.last_24h}</div>
              </div>
              <div className="rounded-lg bg-slate-50 px-2 py-2">
                <div className="text-[10px] text-slate-500">Last upload</div>
                <div className="text-[11px] font-medium text-slate-800">{data.imports.last_at ? fmtDateTime(data.imports.last_at) : '—'}</div>
              </div>
            </div>
            <ul className="divide-y divide-slate-100 text-xs">
              {stageRows(data.imports.by_status).map(([status, n]) => (
                <li key={status} className="flex items-center justify-between py-1.5">
                  <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9px] font-medium ${IMPORT_BADGE[status] ?? IMPORT_BADGE.PENDING}`}>
                    {status}
                  </span>
                  <span className="font-medium text-slate-700">{n}</span>
                </li>
              ))}
              {Object.keys(data.imports.by_status).length === 0 && (
                <li className="py-2 text-slate-400">No imports recorded.</li>
              )}
            </ul>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl">
          <header className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2"><Activity size={15} /> Workflow distribution</h2>
          </header>
          <div className="p-4 grid grid-cols-2 gap-4">
            {[
              ['TG stage', data.workflow.tg_stages],
              ['HOD stage', data.workflow.hod_stages],
            ].map(([label, map]) => (
              <div key={label as string}>
                <h3 className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide mb-2">{label as string}</h3>
                <ul className="space-y-1.5 text-[11px]">
                  {stageRows(map as Record<string, number>).map(([stage, n]) => (
                    <li key={stage} className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 truncate">{humanise(stage)}</span>
                      <span className="font-medium text-slate-800">{n}</span>
                    </li>
                  ))}
                  {Object.keys(map as Record<string, number>).length === 0 && (
                    <li className="text-slate-400">No rows.</li>
                  )}
                </ul>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <SlidersHorizontal size={15} className="text-violet-600" /> Active Attendance Criteria
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Configured minimum attendance threshold applied across Overview, TG, and Student indicators.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-violet-50 text-violet-700 border border-violet-200">
            Attendance ≥ {data.criteria?.min_attendance_pct ?? 75}% &amp; above
          </span>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2"><Settings size={15} /> System settings</h2>
          <span className="text-[10px] text-slate-400">Editable: {data.editable_settings.join(', ') || 'none'} · Read-only: {data.read_only_settings.join(', ') || 'none'}</span>
        </header>
        <ul className="divide-y divide-slate-100 text-xs">
          {data.settings.map((setting) => (
            <li key={setting.key} className="px-4 py-2.5 flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="font-medium text-slate-800 flex items-center gap-1.5">
                  {setting.key}
                  {data.read_only_settings.includes(setting.key) && (
                    <span className="text-[9px] font-semibold text-slate-500 bg-slate-100 border border-slate-200 rounded-full px-1.5 py-0.5">READ-ONLY</span>
                  )}
                </div>
                <div className="text-[10px] text-slate-400">Updated {fmtDateTime(setting.updated_at)}{setting.updated_by_name ? ` by ${setting.updated_by_name}` : ''}</div>
              </div>
              <code className="text-[10px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-2 py-1 max-w-full overflow-x-auto">
                {JSON.stringify(setting.value)}
              </code>
            </li>
          ))}
        </ul>
      </section>

      {data.security && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <header className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <ShieldCheck size={15} className="text-emerald-600" /> Security &amp; Traffic Telemetry
              </h2>
              <p className="text-[10px] text-slate-400">
                Live session, bot-probe &amp; rate-limit protection since {fmtDateTime(data.security.started_at)}
              </p>
            </div>
            <span className="text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full px-2.5 py-0.5">
              Active Scanner Bans: {data.security.active_scanner_bans}
            </span>
          </header>
          <div className="p-4 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-center">
              {[
                ['Total Requests', data.security.total_requests, 'text-slate-900'],
                ['2xx/3xx OK', data.security.status_2xx_3xx, 'text-emerald-700'],
                ['401 Unauth', data.security.status_401, 'text-amber-700'],
                ['403 Denied', data.security.status_403, 'text-orange-700'],
                ['429 Limited', data.security.status_429, 'text-rose-700'],
                ['Bot Probes Blocked', data.security.bot_probes_blocked + data.security.invalid_requests_blocked, 'text-indigo-700'],
              ].map(([label, val, cls]) => (
                <div key={String(label)} className="rounded-lg bg-slate-50 border border-slate-100 px-2.5 py-2">
                  <div className="text-[10px] text-slate-500">{label}</div>
                  <div className={`text-sm font-bold ${cls}`}>{val}</div>
                </div>
              ))}
            </div>
            {data.security.recent_events.length > 0 ? (
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-40 overflow-y-auto text-[11px]">
                {data.security.recent_events.slice(0, 8).map((ev, i) => (
                  <div key={`${ev.ts}-${i}`} className="px-3 py-1.5 flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-semibold text-slate-700 shrink-0">{ev.kind}</span>
                    <span className="text-slate-600 truncate flex-1">{ev.method} {ev.path}</span>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">{ev.ip} · {ev.status}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-slate-400 text-center py-1">No denied requests or bot probes since server start.</div>
            )}
          </div>
        </section>
      )}

      <details className="bg-white border border-slate-200 rounded-xl">
        <summary className="px-4 py-3 text-sm font-semibold text-slate-900 cursor-pointer flex items-center gap-2">
          <Database size={15} /> Applied migrations ({data.database.migrations.length})
        </summary>
        <ul className="divide-y divide-slate-100 text-xs">
          {data.database.migrations.map((migration) => (
            <li key={migration.name} className="px-4 py-2 flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-slate-700">{migration.name}</span>
              <span className="text-slate-400 text-[10px]">{fmtDateTime(migration.applied_at)}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
};

// --------------------------------------------------------------- criteria ---
const ATTENDANCE_PRESETS = [75, 70, 65, 60] as const;

const CriteriaTab: React.FC = () => {
  const [criteria, setCriteria] = useState<CriteriaSnapshot | null>(null);
  const [minAttInput, setMinAttInput] = useState('75');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ criteria: CriteriaSnapshot }>('/api/admin/criteria');
      setCriteria(res.criteria);
      setMinAttInput(String(res.criteria.min_attendance_pct ?? 75));
    } catch (err: any) {
      setError(err?.message || 'Could not load attendance criteria settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const parsedPct = Number(minAttInput);
  const isValidPct = Number.isFinite(parsedPct) && parsedPct >= 0 && parsedPct <= 100 && minAttInput.trim() !== '';

  const saveCriteria = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidPct) {
      setError('Enter a valid minimum attendance percentage between 0 and 100.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.patch<{ criteria: CriteriaSnapshot }>('/api/admin/criteria', {
        min_attendance_pct: parsedPct,
      });
      setCriteria(res.criteria);
      setMinAttInput(String(res.criteria.min_attendance_pct));
      setNotice(`Attendance criteria saved: ${res.criteria.rule_label}. Updated across dashboards cleanly.`);
    } catch (err: any) {
      setError(err?.message || 'Could not save attendance criteria.');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !criteria) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-14 text-center text-xs text-slate-500">
        <span className="inline-flex items-center gap-2"><Loader2 size={15} className="animate-spin" /> Loading criteria settings…</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {notice && <NoticeBanner message={notice} onDismiss={() => setNotice(null)} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <header className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <SlidersHorizontal size={15} className="text-violet-600" /> Attendance Criteria Setting
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Configure minimum attendance percentage required across the department (e.g. 75% &amp; above).
              </p>
            </div>
            <RefreshButton loading={loading} onClick={() => void load()} />
          </header>

          <form onSubmit={saveCriteria} className="p-4 space-y-4">
            <div className="rounded-xl bg-violet-50/70 border border-violet-200 px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-violet-700">Active Rule</div>
                <div className="text-base font-extrabold text-violet-950 mt-0.5">
                  {criteria?.min_attendance_pct ?? 75}% &amp; above
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-white text-violet-700 border border-violet-200 shadow-2xs">
                ≥ {criteria?.min_attendance_pct ?? 75}% Required
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Minimum Attendance Percentage (%)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={minAttInput}
                  onChange={(e) => setMinAttInput(e.target.value)}
                  className="w-36 text-sm font-bold text-slate-900 border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
                  required
                />
                <span className="text-xs font-semibold text-slate-600">% &amp; above (0 – 100%)</span>
              </div>
            </div>

            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 mb-1.5">Quick Presets</div>
              <div className="flex flex-wrap gap-2">
                {ATTENDANCE_PRESETS.map((preset) => {
                  const active = Number(minAttInput) === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setMinAttInput(String(preset))}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        active
                          ? 'bg-violet-600 text-white border-violet-600 shadow-2xs'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {preset}% &amp; above{preset === 75 ? ' (Standard)' : ''}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[10px] text-slate-400">
                {criteria?.updated_at
                  ? `Last updated ${fmtDateTime(criteria.updated_at)}${criteria.updated_by_name ? ` by ${criteria.updated_by_name}` : ''}`
                  : 'Default department policy (75% & above)'}
              </div>
              <button
                type="submit"
                disabled={saving || !isValidPct}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg px-4 py-2 shadow-2xs disabled:opacity-50"
              >
                {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                {saving ? 'Saving Criteria…' : 'Save Attendance Criteria'}
              </button>
            </div>
          </form>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <header className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <ShieldCheck size={15} className="text-emerald-600" /> Department Policy Baselines
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Existing academic &amp; clearance criteria remain intact without altering semester workflows.
            </p>
          </header>
          <div className="p-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-slate-600">Active Policy</span>
              <span className="font-semibold text-slate-900">{criteria?.policy_name ?? 'Institution Default Policy'}</span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-slate-600">Attendance Requirement</span>
              <span className="font-bold text-violet-700">{criteria?.min_attendance_pct ?? 75}% &amp; above</span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-slate-600">MST Qualifying Baseline (Sem 5)</span>
              <span className="font-semibold text-slate-800">{criteria?.min_mst_marks ?? 7} / {criteria?.max_mst_marks ?? 20}</span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">Required Assignments</span>
              <span className="font-semibold text-slate-800">{criteria?.required_assignments ?? 5} Assignments</span>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-[11px] text-slate-600">
              Changes made here are recorded in the immutable HOD audit trail and update attendance indicators across HOD, TG, and Student dashboards immediately.
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

// ------------------------------------------------------------------- users ---
interface StatusDialog { user: AdminUser; nextStatus: 'ACTIVE' | 'INACTIVE' }
interface ResetDialog { user: AdminUser }

const UsersTab: React.FC = () => {
  const { user: sessionUser } = useAuth();
  const [data, setData] = useState<UsersResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [qDraft, setQDraft] = useState('');
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);

  const [statusDialog, setStatusDialog] = useState<StatusDialog | null>(null);
  const [resetDialog, setResetDialog] = useState<ResetDialog | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState<{ user: AdminUser; password: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (q) params.set('q', q);
      if (role) params.set('role', role);
      if (status) params.set('status', status);
      setData(await api.get<UsersResponse>(`/api/admin/users?${params.toString()}`));
    } catch (err: any) {
      setError(err?.message || 'Could not load the user directory.');
    } finally {
      setLoading(false);
    }
  }, [page, limit, q, role, status]);

  useEffect(() => { void load(); }, [load]);

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    setPage(1);
    setQ(qDraft.trim());
  };

  const resetFilters = () => {
    setQDraft(''); setQ(''); setRole(''); setStatus(''); setPage(1);
  };

  const applyStatus = async () => {
    if (!statusDialog) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ user: AdminUser; changed: boolean }>(
        `/api/admin/users/${statusDialog.user.id}/status`,
        { status: statusDialog.nextStatus, reason: reason.trim() || undefined }
      );
      setNotice(
        res.changed
          ? `${res.user.full_name} is now ${res.user.status.toLowerCase()}.`
          : `${res.user.full_name} was already ${res.user.status.toLowerCase()}.`
      );
      setStatusDialog(null);
      setReason('');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not change the account status.');
    } finally {
      setBusy(false);
    }
  };

  const applyReset = async () => {
    if (!resetDialog) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ user: AdminUser; temporary_password: string; notice: string }>(
        `/api/admin/users/${resetDialog.user.id}/reset-password`
      );
      setTemporaryPassword({ user: res.user, password: res.temporary_password });
      setResetDialog(null);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not reset the password.');
    } finally {
      setBusy(false);
    }
  };

  const pages = Math.max(0, data?.pagination.pages ?? 0);

  return (
    <div className="space-y-4">
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {notice && <NoticeBanner message={notice} onDismiss={() => setNotice(null)} />}

      <div className="bg-white border border-slate-200 rounded-xl p-3">
        <form onSubmit={submitSearch} className="flex flex-wrap items-end gap-2">
          <label className="flex-1 min-w-[200px]">
            <span className="block text-[10px] font-medium text-slate-500 mb-1">Search name, username or email</span>
            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={qDraft} onChange={(e) => setQDraft(e.target.value)}
                placeholder="e.g. fac005 or FAC005"
                className="w-full text-xs border border-slate-300 rounded-lg pl-8 pr-2.5 py-2 bg-white" />
            </div>
          </label>
          <label>
            <span className="block text-[10px] font-medium text-slate-500 mb-1">Role</span>
            <select value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}
              className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white">
              <option value="">All roles</option>
              {ROLES.map((r) => <option key={r} value={r}>{r} ({data?.facets.roles[r] ?? 0})</option>)}
            </select>
          </label>
          <label>
            <span className="block text-[10px] font-medium text-slate-500 mb-1">Status</span>
            <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}
              className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white">
              <option value="">All statuses</option>
              <option value="ACTIVE">Active ({data?.facets.statuses.ACTIVE ?? 0})</option>
              <option value="INACTIVE">Inactive ({data?.facets.statuses.INACTIVE ?? 0})</option>
            </select>
          </label>
          <button type="submit" className="text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3.5 py-2">
            Search
          </button>
          <button type="button" onClick={resetFilters}
            className="text-xs font-medium text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg px-3 py-2">
            Reset
          </button>
          <div className="ml-auto"><RefreshButton loading={loading} onClick={() => void load()} /></div>
        </form>
      </div>

      {temporaryPassword && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
              <KeyRound size={15} /> One-time password for {temporaryPassword.user.full_name} ({temporaryPassword.user.username})
            </div>
            <button onClick={() => setTemporaryPassword(null)} className="text-amber-600" aria-label="Dismiss temporary password">
              <X size={15} />
            </button>
          </div>
          <code className="block text-sm font-mono text-amber-950 bg-white border border-amber-200 rounded-lg px-3 py-2 select-all">
            {temporaryPassword.password}
          </code>
          <p className="text-[11px] text-amber-800">
            This password is shown once. The user must change it before any other action. Share it through a secure channel.
          </p>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="text-left font-medium px-3 py-2.5">User</th>
                <th className="text-left font-medium px-3 py-2.5">Roles</th>
                <th className="text-left font-medium px-3 py-2.5">Status</th>
                <th className="text-left font-medium px-3 py-2.5 hidden lg:table-cell">Identity</th>
                <th className="text-left font-medium px-3 py-2.5 hidden xl:table-cell">Last login</th>
                <th className="text-right font-medium px-3 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!data ? (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                  {loading ? <span className="inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading users…</span> : 'No user data.'}
                </td></tr>
              ) : data.users.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">No users match these filters.</td></tr>
              ) : data.users.map((row) => {
                const isSelf = row.id === sessionUser?.id;
                return (
                  <tr key={row.id} className="hover:bg-slate-50/60">
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-800 flex items-center gap-1.5">
                        {row.full_name}
                        {isSelf && <span className="text-[9px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-1.5 py-0.5">YOU</span>}
                      </div>
                      <div className="text-[10px] text-slate-400">{row.username}{row.email ? ` · ${row.email}` : ''}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {row.roles.map((r) => (
                          <span key={r} className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[9px] font-medium ${ROLE_BADGE[r] ?? ROLE_BADGE.STUDENT}`}>
                            {r}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9px] font-medium ${STATUS_BADGE[row.status]}`}>
                        {row.status}
                      </span>
                      {row.must_change_password && (
                        <div className="text-[9px] text-amber-700 mt-0.5">password rotation pending</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 hidden lg:table-cell text-[10px] text-slate-500">
                      {row.employee_id ? `${row.employee_id}${row.designation ? ` · ${row.designation}` : ''}` : null}
                      {row.enrollment_number ? `${row.enrollment_number}${row.section_name ? ` · Section ${row.section_name}` : ''}` : null}
                      {!row.employee_id && !row.enrollment_number ? '—' : null}
                    </td>
                    <td className="px-3 py-2.5 hidden xl:table-cell text-[10px] text-slate-500">{fmtDateTime(row.last_login_at)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={isSelf}
                          title={isSelf ? 'You cannot change your own account status.' : undefined}
                          onClick={() => { setStatusDialog({ user: row, nextStatus: row.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }); setReason(''); }}
                          className={`inline-flex items-center gap-1 text-[10px] font-medium rounded-md border px-2 py-1 ${
                            isSelf
                              ? 'text-slate-300 border-slate-200 cursor-not-allowed'
                              : row.status === 'ACTIVE'
                                ? 'text-rose-700 border-rose-200 hover:bg-rose-50'
                                : 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                          }`}
                        >
                          {row.status === 'ACTIVE' ? <UserX size={11} /> : <UserCheck size={11} />}
                          {row.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
                        </button>
                        <button
                          type="button"
                          disabled={isSelf || row.status !== 'ACTIVE'}
                          title={isSelf ? 'Use your own change-password flow.' : undefined}
                          onClick={() => setResetDialog({ user: row })}
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md px-2 py-1 disabled:text-slate-300 disabled:cursor-not-allowed"
                        >
                          <KeyRound size={11} /> Reset
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data && data.pagination.total > 0 && (
          <div className="px-3 py-2.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              Page {data.pagination.page} of {Math.max(1, pages)} · {data.pagination.total} users
            </span>
            <div className="flex items-center gap-2">
              <select value={limit} onChange={(e) => { setLimit(Number(e.target.value)); setPage(1); }}
                className="text-xs border border-slate-300 rounded-lg px-2 py-1 bg-white">
                <option value={10}>10 / page</option>
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
              <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={data.pagination.page <= 1 || loading}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg px-2.5 py-1.5">
                <ChevronLeft size={13} /> Previous
              </button>
              <button onClick={() => setPage((p) => p + 1)} disabled={data.pagination.page >= pages || loading}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg px-2.5 py-1.5">
                Next <ChevronRight size={13} />
              </button>
            </div>
          </div>
        )}
      </div>

      {statusDialog && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {statusDialog.nextStatus === 'INACTIVE' ? 'Suspend' : 'Reactivate'} {statusDialog.user.full_name}?
            </h3>
            <p className="text-xs text-slate-600">
              {statusDialog.nextStatus === 'INACTIVE'
                ? 'The user will be signed out and cannot log in until reactivated. Existing workflow data is preserved.'
                : 'The user will be able to log in again with their existing password.'}
            </p>
            <label className="block">
              <span className="block text-[10px] font-medium text-slate-500 mb-1">Reason (optional, audited)</span>
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500}
                className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2" />
            </label>
            <div className="flex justify-end gap-2">
              <button onClick={() => setStatusDialog(null)} disabled={busy}
                className="text-xs font-medium text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg px-3 py-2">Cancel</button>
              <button onClick={() => void applyStatus()} disabled={busy}
                className={`inline-flex items-center gap-1.5 text-xs font-medium text-white rounded-lg px-3 py-2 disabled:opacity-60 ${
                  statusDialog.nextStatus === 'INACTIVE' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
                }`}>
                {busy && <Loader2 size={13} className="animate-spin" />}
                {statusDialog.nextStatus === 'INACTIVE' ? 'Suspend account' : 'Reactivate account'}
              </button>
            </div>
          </div>
        </div>
      )}

      {resetDialog && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Reset password for {resetDialog.user.full_name}?</h3>
            <p className="text-xs text-slate-600">
              A one-time temporary password will replace the current password. The user must change it before any
              other action, and any outstanding reset link is invalidated.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setResetDialog(null)} disabled={busy}
                className="text-xs font-medium text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg px-3 py-2">Cancel</button>
              <button onClick={() => void applyReset()} disabled={busy}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3 py-2 disabled:opacity-60">
                {busy && <Loader2 size={13} className="animate-spin" />}
                Issue temporary password
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ----------------------------------------------------------------- imports ---
const ImportsTab: React.FC = () => {
  const [data, setData] = useState<ImportsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qDraft, setQDraft] = useState('');
  const [q, setQ] = useState('');
  const [scope, setScope] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (q) params.set('q', q);
      if (scope) params.set('scope', scope);
      if (status) params.set('status', status);
      setData(await api.get<ImportsResponse>(`/api/admin/imports?${params.toString()}`));
    } catch (err: any) {
      setError(err?.message || 'Could not load the import history.');
    } finally {
      setLoading(false);
    }
  }, [page, limit, q, scope, status]);

  useEffect(() => { void load(); }, [load]);

  const pages = Math.max(0, data?.pagination.pages ?? 0);

  return (
    <div className="space-y-4">
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      <div className="bg-white border border-slate-200 rounded-xl p-3">
        <form onSubmit={(e) => { e.preventDefault(); setPage(1); setQ(qDraft.trim()); }} className="flex flex-wrap items-end gap-2">
          <label className="flex-1 min-w-[200px]">
            <span className="block text-[10px] font-medium text-slate-500 mb-1">Search filename or uploader</span>
            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={qDraft} onChange={(e) => setQDraft(e.target.value)} placeholder="e.g. faculty.xlsx"
                className="w-full text-xs border border-slate-300 rounded-lg pl-8 pr-2.5 py-2 bg-white" />
            </div>
          </label>
          <label>
            <span className="block text-[10px] font-medium text-slate-500 mb-1">Scope</span>
            <select value={scope} onChange={(e) => { setScope(e.target.value); setPage(1); }}
              className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white">
              <option value="">All scopes</option>
              {SCOPES.map((s) => <option key={s} value={s}>{humanise(s)} ({data?.facets.scopes[s] ?? 0})</option>)}
            </select>
          </label>
          <label>
            <span className="block text-[10px] font-medium text-slate-500 mb-1">Status</span>
            <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}
              className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white">
              <option value="">All statuses</option>
              {IMPORT_STATUSES.map((s) => <option key={s} value={s}>{s} ({data?.facets.statuses[s] ?? 0})</option>)}
            </select>
          </label>
          <button type="submit" className="text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3.5 py-2">Search</button>
          <button type="button" onClick={() => { setQDraft(''); setQ(''); setScope(''); setStatus(''); setPage(1); }}
            className="text-xs font-medium text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg px-3 py-2">Reset</button>
          <div className="ml-auto"><RefreshButton loading={loading} onClick={() => void load()} /></div>
        </form>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="text-left font-medium px-3 py-2.5">File</th>
                <th className="text-left font-medium px-3 py-2.5">Scope</th>
                <th className="text-left font-medium px-3 py-2.5 hidden lg:table-cell">Target</th>
                <th className="text-left font-medium px-3 py-2.5 hidden xl:table-cell">Uploader</th>
                <th className="text-left font-medium px-3 py-2.5">Status</th>
                <th className="text-right font-medium px-3 py-2.5">Rows</th>
                <th className="text-left font-medium px-3 py-2.5 hidden xl:table-cell">Uploaded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!data ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                  {loading ? <span className="inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading imports…</span> : 'No import data.'}
                </td></tr>
              ) : data.imports.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">No imports match these filters.</td></tr>
              ) : data.imports.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/60">
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-slate-800 break-all">{row.original_filename}</div>
                    <div className="text-[9px] text-slate-400 font-mono">{shortId(row.id)} · {row.sheets_count ?? 0} sheet(s)</div>
                  </td>
                  <td className="px-3 py-2.5 text-[10px] text-slate-600">{humanise(row.scope)}</td>
                  <td className="px-3 py-2.5 hidden lg:table-cell text-[10px] text-slate-500">
                    {row.subject_code ? `${row.subject_code}${row.section_name ? ` · Section ${row.section_name}` : ''}` : row.section_name ? `Section ${row.section_name}` : '—'}
                  </td>
                  <td className="px-3 py-2.5 hidden xl:table-cell text-[10px] text-slate-500">
                    {row.actor_name ?? '—'}{row.actor_username ? ` (${row.actor_username})` : ''}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9px] font-medium ${IMPORT_BADGE[row.status] ?? IMPORT_BADGE.PENDING}`}>
                      {row.status}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right text-[10px] text-slate-600 whitespace-nowrap">
                    <div>{row.rows_total ?? 0} total</div>
                    <div className="text-slate-400">
                      +{row.rows_new ?? 0} · ~{row.rows_changed ?? 0} · ={row.rows_unchanged ?? 0}
                      {Number(row.rows_invalid ?? 0) > 0 ? ` · !${row.rows_invalid}` : ''}
                      {Number(row.rows_conflict ?? 0) > 0 ? ` · C${row.rows_conflict}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 hidden xl:table-cell text-[10px] text-slate-500 whitespace-nowrap">
                    <div>{fmtDateTime(row.created_at)}</div>
                    {row.completed_at && <div className="text-slate-400">done {fmtDateTime(row.completed_at)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data && data.pagination.total > 0 && (
          <div className="px-3 py-2.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>Page {data.pagination.page} of {Math.max(1, pages)} · {data.pagination.total} imports</span>
            <div className="flex items-center gap-2">
              <select value={limit} onChange={(e) => { setLimit(Number(e.target.value)); setPage(1); }}
                className="text-xs border border-slate-300 rounded-lg px-2 py-1 bg-white">
                <option value={10}>10 / page</option>
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
              <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={data.pagination.page <= 1 || loading}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg px-2.5 py-1.5">
                <ChevronLeft size={13} /> Previous
              </button>
              <button onClick={() => setPage((p) => p + 1)} disabled={data.pagination.page >= pages || loading}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg px-2.5 py-1.5">
                Next <ChevronRight size={13} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// ------------------------------------------------------------- notifications ---
const NotificationsTab: React.FC = () => {
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [roles, setRoles] = useState<string[]>(['FACULTY']);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [days, setDays] = useState('90');
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [purging, setPurging] = useState(false);
  const [purgeResult, setPurgeResult] = useState<{ deleted: number; retained_unread: number; cutoff: string; policy: string } | null>(null);

  const toggleRole = (role: string) => {
    setRoles((prev) => (prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]));
  };

  const sendBroadcast = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (roles.length === 0) { setError('Select at least one recipient role.'); return; }
    setSending(true);
    try {
      const res = await api.post<{ recipients: number; roles: string[]; title: string }>('/api/admin/broadcast', {
        title: title.trim(), message: message.trim(), roles,
      });
      setNotice(
        res.recipients === 0
          ? `No active recipients matched ${res.roles.join(', ')}. The broadcast was not stored.`
          : `Broadcast sent to ${res.recipients} ${res.roles.join(', ')} recipient${res.recipients === 1 ? '' : 's'}.`
      );
      setTitle('');
      setMessage('');
    } catch (err: any) {
      setError(err?.message || 'Could not send the broadcast.');
    } finally {
      setSending(false);
    }
  };

  const purge = async () => {
    setPurging(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ deleted: number; retained_unread: number; cutoff: string; policy: string }>(
        '/api/admin/notifications/purge',
        { olderThanDays: Number(days) }
      );
      setPurgeResult(res);
      setConfirmPurge(false);
    } catch (err: any) {
      setError(err?.message || 'Could not purge notifications.');
    } finally {
      setPurging(false);
    }
  };

  return (
    <div className="space-y-5">
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {notice && <NoticeBanner message={notice} onDismiss={() => setNotice(null)} />}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <section className="bg-white border border-slate-200 rounded-xl">
          <header className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2"><Bell size={15} /> Send a notification</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Creates one real inbox notification per active user in the selected roles. You are never a recipient of your own broadcast.
            </p>
          </header>
          <form onSubmit={sendBroadcast} className="p-4 space-y-3">
            <label className="block">
              <span className="block text-[10px] font-medium text-slate-500 mb-1">Title (max 120)</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120}
                className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2" placeholder="e.g. Department meeting" />
            </label>
            <label className="block">
              <span className="block text-[10px] font-medium text-slate-500 mb-1">Message (max 1000)</span>
              <textarea value={message} onChange={(e) => setMessage(e.target.value)} required maxLength={1000} rows={4}
                className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2" placeholder="What should recipients know?" />
            </label>
            <fieldset>
              <legend className="block text-[10px] font-medium text-slate-500 mb-1.5">Recipient roles</legend>
              <div className="flex flex-wrap gap-2">
                {ROLES.map((role) => (
                  <label key={role}
                    className={`inline-flex items-center gap-1.5 text-[11px] font-medium border rounded-full px-3 py-1.5 cursor-pointer ${
                      roles.includes(role) ? 'text-blue-700 bg-blue-50 border-blue-300' : 'text-slate-600 bg-white border-slate-200'
                    }`}>
                    <input type="checkbox" checked={roles.includes(role)} onChange={() => toggleRole(role)} className="sr-only" />
                    {role}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[10px] text-slate-400">Recipient count is resolved on the server.</span>
              <button type="submit" disabled={sending || !title.trim() || !message.trim() || roles.length === 0}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3.5 py-2 disabled:opacity-50">
                {sending ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send broadcast
              </button>
            </div>
          </form>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl">
          <header className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2"><Trash2 size={15} /> Notification retention</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Permanently deletes <strong>read</strong> notifications older than the cutoff. Unread notifications are always retained.
            </p>
          </header>
          <div className="p-4 space-y-3">
            <label className="block">
              <span className="block text-[10px] font-medium text-slate-500 mb-1">Older than (days, 1–3650)</span>
              <input type="number" min={1} max={3650} value={days} onChange={(e) => setDays(e.target.value)}
                className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2" />
            </label>
            <p className="text-[11px] text-slate-500">
              Cutoff: <span className="font-medium text-slate-700">
                {Number(days) >= 1 && Number(days) <= 3650
                  ? new Date(Date.now() - Number(days) * 86400000).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
                  : 'invalid'}
              </span>
            </p>
            <button type="button" disabled={purging || !(Number(days) >= 1 && Number(days) <= 3650)}
              onClick={() => setConfirmPurge(true)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 border border-rose-200 bg-rose-50 hover:bg-rose-100 rounded-lg px-3.5 py-2 disabled:opacity-50">
              <Trash2 size={13} /> Purge read notifications
            </button>

            {purgeResult && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600 space-y-1">
                <div className="font-semibold text-slate-800">Last purge completed</div>
                <div>Deleted: <strong>{purgeResult.deleted}</strong> · Retained unread before cutoff: <strong>{purgeResult.retained_unread}</strong></div>
                <div>Cutoff: {fmtDateTime(purgeResult.cutoff)}</div>
                <div className="text-slate-400">{purgeResult.policy}</div>
              </div>
            )}

            <div className="pt-2 border-t border-slate-100 text-[10px] text-slate-400">
              Purges are audited with the actor, cutoff and deleted row count.
            </div>
          </div>
        </section>
      </div>

      <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-[11px] text-blue-800 flex items-start gap-2">
        <ShieldCheck size={15} className="mt-0.5 shrink-0" />
        <span>
          Administration actions are restricted to HOD accounts and written to the append-only audit trail. Account
          suspension invalidates cached sessions; a suspended user cannot log in.
        </span>
      </div>

      {confirmPurge && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Delete read notifications older than {days} day(s)?</h3>
            <p className="text-xs text-slate-600">
              This permanently removes matching rows from the notifications table. Unread notifications and all
              workflow records are untouched. The action is audited and cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmPurge(false)} disabled={purging}
                className="text-xs font-medium text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg px-3 py-2">Cancel</button>
              <button onClick={() => void purge()} disabled={purging}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-white bg-rose-600 hover:bg-rose-700 rounded-lg px-3 py-2 disabled:opacity-60">
                {purging ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                Delete notifications
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// -------------------------------------------------------------------- page ---
const TABS: Array<{ id: Tab; label: string; icon: React.ElementType }> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'criteria', label: 'Criteria Settings', icon: SlidersHorizontal },
  { id: 'users', label: 'Users & Accounts', icon: Users },
  { id: 'imports', label: 'Import History', icon: FileSpreadsheet },
  { id: 'notifications', label: 'Broadcast & Retention', icon: Bell },
];

export const AdminPage: React.FC = () => {
  const [tab, setTab] = useState<Tab>('overview');
  const [securityOpen, setSecurityOpen] = useState(false);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <Settings size={20} className="text-violet-600" /> Administration
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Live system health, account controls, department-wide import history and notification operations.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSecurityOpen(true)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-blue-700 rounded-lg px-3 py-1.5 shadow-sm transition-colors"
          >
            <KeyRound size={13} /> Change My Password / ID
          </button>
          <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-violet-700 bg-violet-50 border border-violet-200 rounded-full px-2.5 py-1">
            <ShieldCheck size={12} /> HOD-only · audited
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-px">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-t-lg border-b-2 ${
              tab === id
                ? 'text-violet-700 border-violet-600 bg-violet-50/60'
                : 'text-slate-500 border-transparent hover:text-slate-800 hover:bg-slate-50'
            }`}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && <OverviewTab />}
      {tab === 'criteria' && <CriteriaTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'imports' && <ImportsTab />}
      {tab === 'notifications' && <NotificationsTab />}

      <p className="text-[10px] text-slate-400">
        Server-side guards: an HOD cannot change their own account status or issue themselves a temporary password;
        the last active HOD cannot be deactivated; the active academic session setting is read-only.
      </p>
      <AccountSecurityModal open={securityOpen} onClose={() => setSecurityOpen(false)} />
    </div>
  );
};

export default AdminPage;
