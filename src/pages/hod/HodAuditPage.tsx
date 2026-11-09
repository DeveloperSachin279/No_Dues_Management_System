import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, BarChart3, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  FileClock, Filter, Loader2, RefreshCw, Search, ShieldCheck,
  UserCheck, X,
} from 'lucide-react';
import { api } from '../../api/client';

/* HOD audit & approval ledger — Phase 9.
 * Read-only views over the append-only audit_logs and approval_actions tables.
 * The backend enforces HOD-only access; date filters are validated server-side.
 * No row can be edited or deleted from this UI. */

interface Pagination { page: number; limit: number; total: number; pages: number }
interface Facets {
  actions: string[];
  entity_types: string[];
  record_types: string[];
  actor_roles: string[];
}

interface AuditLog {
  id: string;
  actor_id: string | null;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  reason: string | null;
  ip_address: string | null;
  import_ref: string | null;
  created_at: string;
  has_changes: boolean;
  actor_name: string | null;
  actor_username: string | null;
}

interface AuditDetail {
  id: string;
  actor_id: string | null;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  old_value: unknown;
  new_value: unknown;
  reason: string | null;
  ip_address: string | null;
  import_ref: string | null;
  created_at: string;
  actor_name: string | null;
  actor_username: string | null;
}

interface ApprovalAction {
  id: string;
  actor_id: string | null;
  actor_role: string;
  action: string;
  record_type: string;
  record_id: string;
  student_id: string | null;
  entry_stage: string | null;
  exit_stage: string | null;
  reason: string | null;
  created_at: string;
  actor_name: string | null;
  actor_username: string | null;
  enrollment_number: string | null;
  student_name: string | null;
}

interface AuditListResponse {
  logs: AuditLog[];
  pagination: Pagination;
  facets: Facets;
}

interface LedgerListResponse {
  actions: ApprovalAction[];
  pagination: Pagination;
  facets: Facets;
}

type Tab = 'audit' | 'ledger';

const ACTION_META: Record<string, string> = {
  APPROVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  FORWARD: 'bg-blue-50 text-blue-700 border-blue-200',
  VERIFY: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  RETURN: 'bg-amber-50 text-amber-800 border-amber-200',
  REJECT: 'bg-rose-50 text-rose-700 border-rose-200',
  BLOCK: 'bg-rose-100 text-rose-800 border-rose-300',
  REOPEN: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  STALE_MARKED: 'bg-amber-50 text-amber-800 border-amber-200',
};

function ActionBadge({ action }: { action: string }) {
  return (
    <span className={`inline-flex items-center rounded-full border font-medium px-2 py-0.5 text-[10px] whitespace-nowrap ${ACTION_META[action] ?? 'bg-slate-100 text-slate-600 border-slate-200'}`}>
      {action.replace(/_/g, ' ')}
    </span>
  );
}

function roleLabel(role: string): string {
  return role ? role.charAt(0) + role.slice(1).toLowerCase() : '—';
}

function fmtDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function prettyJson(value: unknown): string {
  if (value === null || value === undefined) return '—';
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

export const HodAuditPage: React.FC = () => {
  const [tab, setTab] = useState<Tab>('audit');

  const [auditData, setAuditData] = useState<AuditListResponse | null>(null);
  const [ledgerData, setLedgerData] = useState<LedgerListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Shared filters.
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [action, setAction] = useState('');
  const [actorRole, setActorRole] = useState('');
  const [entityType, setEntityType] = useState('');
  const [recordType, setRecordType] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Audit detail expansion.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AuditDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Switching tabs changes the resource; reset resource-specific filters.
  const switchTab = (next: Tab) => {
    if (next === tab) return;
    setTab(next);
    setAction('');
    setEntityType('');
    setRecordType('');
    setPage(1);
    setExpandedId(null);
    setDetail(null);
    setError(null);
  };

  const loadAudit = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (action) params.set('action', action);
      if (entityType) params.set('entityType', entityType);
      if (actorRole) params.set('actorRole', actorRole);
      params.set('page', String(page));
      params.set('limit', String(pageSize));
      setAuditData(await api.get<AuditListResponse>(`/api/audit/logs?${params.toString()}`));
    } catch (err: any) {
      setError(err?.message || 'Could not load the audit trail.');
    } finally {
      setLoading(false);
    }
  }, [q, from, to, action, entityType, actorRole, page, pageSize]);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (action) params.set('action', action);
      if (recordType) params.set('recordType', recordType);
      if (actorRole) params.set('actorRole', actorRole);
      params.set('page', String(page));
      params.set('limit', String(pageSize));
      setLedgerData(await api.get<LedgerListResponse>(`/api/audit/approval-actions?${params.toString()}`));
    } catch (err: any) {
      setError(err?.message || 'Could not load the approval ledger.');
    } finally {
      setLoading(false);
    }
  }, [q, from, to, action, recordType, actorRole, page, pageSize]);

  useEffect(() => {
    if (tab === 'audit') void loadAudit();
    else void loadLedger();
  }, [tab, loadAudit, loadLedger]);

  const toggleDetail = async (id: string) => {
    if (expandedId === id) {
      setExpandedId(null);
      setDetail(null);
      return;
    }
    setExpandedId(id);
    setDetail(null);
    setDetailLoading(true);
    setError(null);
    try {
      const res = await api.get<{ log: AuditDetail }>(`/api/audit/logs/${id}`);
      setDetail(res.log);
    } catch (err: any) {
      setError(err?.message || 'Could not load the audit detail.');
      setExpandedId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const active = tab === 'audit' ? auditData : ledgerData;

  const facetActions = useMemo(() => {
    const list = active?.facets.actions ?? [];
    return Array.from(new Set(list)).sort();
  }, [active]);

  const roleOptions = useMemo(() => {
    const list = active?.facets.actor_roles ?? [];
    const base = ['HOD', 'FACULTY', 'TG', 'STUDENT', 'SYSTEM'];
    return Array.from(new Set([...base, ...list]));
  }, [active]);

  const clearFilters = () => {
    setSearchInput('');
    setQ('');
    setFrom('');
    setTo('');
    setAction('');
    setActorRole('');
    setEntityType('');
    setRecordType('');
    setPage(1);
  };

  const hasFilters = !!(q || from || to || action || actorRole || entityType || recordType);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck size={20} className="text-blue-600" />
            Audit Trail &amp; Approval Ledger
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            HOD-only · append-only records · every workflow transition is captured with actor, stage and reason
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/hod/reports"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3 py-2"
          >
            <BarChart3 size={14} /> Reports
          </Link>
          <button
            onClick={() => { if (tab === 'audit') void loadAudit(); else void loadLedger(); }}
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

      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-px">
        <button
          onClick={() => switchTab('audit')}
          className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-t-lg border-b-2 ${
            tab === 'audit'
              ? 'text-blue-700 border-blue-600 bg-blue-50/60'
              : 'text-slate-500 border-transparent hover:text-slate-800 hover:bg-slate-50'
          }`}
        >
          <FileClock size={14} /> Audit trail
        </button>
        <button
          onClick={() => switchTab('ledger')}
          className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-t-lg border-b-2 ${
            tab === 'ledger'
              ? 'text-blue-700 border-blue-600 bg-blue-50/60'
              : 'text-slate-500 border-transparent hover:text-slate-800 hover:bg-slate-50'
          }`}
        >
          <UserCheck size={14} /> Approval ledger
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={tab === 'audit' ? 'Search action, entity, actor or reason…' : 'Search student, actor or reason…'}
              className="text-xs border border-slate-300 rounded-lg pl-8 pr-3 py-2 bg-white w-64 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
            From
            <input
              type="date"
              value={from}
              onChange={(e) => { setFrom(e.target.value); setPage(1); }}
              className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
            To
            <input
              type="date"
              value={to}
              onChange={(e) => { setTo(e.target.value); setPage(1); }}
              className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
            />
          </label>
          <select
            value={action}
            onChange={(e) => { setAction(e.target.value); setPage(1); }}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white max-w-[220px]"
          >
            <option value="">All actions</option>
            {facetActions.map((value) => <option key={value} value={value}>{value.replace(/_/g, ' ')}</option>)}
          </select>
          <select
            value={actorRole}
            onChange={(e) => { setActorRole(e.target.value); setPage(1); }}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
          >
            <option value="">All roles</option>
            {roleOptions.map((value) => <option key={value} value={value}>{roleLabel(value)}</option>)}
          </select>
          {tab === 'audit' ? (
            <select
              value={entityType}
              onChange={(e) => { setEntityType(e.target.value); setPage(1); }}
              className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
            >
              <option value="">All entity types</option>
              {(auditData?.facets.entity_types ?? []).map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          ) : (
            <select
              value={recordType}
              onChange={(e) => { setRecordType(e.target.value); setPage(1); }}
              className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
            >
              <option value="">All record types</option>
              <option value="SUBJECT">SUBJECT</option>
              <option value="TG">TG</option>
              <option value="HOD">HOD</option>
            </select>
          )}
          {hasFilters && (
            <button
              onClick={clearFilters}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 border border-slate-200 rounded-lg px-2 py-1.5"
            >
              <X size={12} /> Clear filters
            </button>
          )}
          <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-slate-400">
            <Filter size={11} /> {active?.pagination.total ?? 0} matching row(s)
          </span>
        </div>
      </div>

      {tab === 'audit' && (
        <div className="space-y-3">
          {!auditData ? (
            <div className="bg-white border border-slate-200 rounded-xl px-5 py-10 text-center text-sm text-slate-600">
              {loading ? 'Loading audit trail…' : 'No audit data available.'}
            </div>
          ) : (
            <>
              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px]">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="text-left font-medium px-4 py-2.5">Time</th>
                        <th className="text-left font-medium px-3 py-2.5">Actor</th>
                        <th className="text-left font-medium px-3 py-2.5">Role</th>
                        <th className="text-left font-medium px-3 py-2.5">Action</th>
                        <th className="text-left font-medium px-3 py-2.5">Entity</th>
                        <th className="text-left font-medium px-3 py-2.5">Reason</th>
                        <th className="text-left font-medium px-3 py-2.5">Changes</th>
                        <th className="px-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {auditData.logs.length === 0 && (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                            No audit rows match the current filters.
                          </td>
                        </tr>
                      )}
                      {auditData.logs.map((log) => {
                        const open = expandedId === log.id;
                        return (
                          <React.Fragment key={log.id}>
                            <tr
                              onClick={() => void toggleDetail(log.id)}
                              className={`cursor-pointer hover:bg-slate-50/70 ${open ? 'bg-blue-50/40' : ''}`}
                            >
                              <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{fmtDateTime(log.created_at)}</td>
                              <td className="px-3 py-2.5 text-slate-700">
                                <div className="font-medium">{log.actor_name ?? 'System'}</div>
                                {log.actor_username && <div className="text-[10px] text-slate-400">@{log.actor_username}</div>}
                              </td>
                              <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{roleLabel(log.actor_role)}</td>
                              <td className="px-3 py-2.5"><ActionBadge action={log.action} /></td>
                              <td className="px-3 py-2.5">
                                <div className="text-slate-600">{log.entity_type}</div>
                                <div className="text-[10px] font-mono text-slate-400 max-w-[150px] truncate" title={log.entity_id}>{log.entity_id}</div>
                              </td>
                              <td className="px-3 py-2.5 text-slate-500 max-w-[200px]">
                                <div className="truncate" title={log.reason ?? ''}>{log.reason ?? '—'}</div>
                              </td>
                              <td className="px-3 py-2.5">
                                {log.has_changes
                                  ? <span className="text-[10px] font-medium text-blue-700">old → new</span>
                                  : <span className="text-[10px] text-slate-400">—</span>}
                              </td>
                              <td className="px-2 py-2.5 text-slate-400">
                                {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                              </td>
                            </tr>
                            {open && (
                              <tr className="bg-slate-50/70">
                                <td colSpan={8} className="px-4 py-3">
                                  {detailLoading ? (
                                    <div className="flex items-center gap-2 text-[11px] text-slate-500">
                                      <Loader2 size={13} className="animate-spin" /> Loading entry…
                                    </div>
                                  ) : detail ? (
                                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                      <div>
                                        <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1">Old value</div>
                                        <pre className="text-[10px] bg-white border border-slate-200 rounded-lg p-2.5 overflow-x-auto max-h-56 text-slate-700">{prettyJson(detail.old_value)}</pre>
                                      </div>
                                      <div>
                                        <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1">New value</div>
                                        <pre className="text-[10px] bg-white border border-slate-200 rounded-lg p-2.5 overflow-x-auto max-h-56 text-slate-700">{prettyJson(detail.new_value)}</pre>
                                      </div>
                                      <div className="lg:col-span-2 flex flex-wrap gap-4 text-[10px] text-slate-500">
                                        <span>Entry ID: <span className="font-mono">{detail.id}</span></span>
                                        <span>Entity ID: <span className="font-mono">{detail.entity_id}</span></span>
                                        {detail.import_ref && <span>Import ref: <span className="font-mono">{detail.import_ref}</span></span>}
                                        {detail.ip_address && <span>IP: {detail.ip_address}</span>}
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="text-[11px] text-slate-500">No detail available.</div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
              <Pager pagination={auditData.pagination} loading={loading} onPage={setPage} pageSize={pageSize} onPageSize={(n) => { setPageSize(n); setPage(1); }} />
              <p className="text-[10px] text-slate-400">
                audit_logs is append-only: database triggers block UPDATE and DELETE. Click a row to inspect the stored
                old/new values. Actor names are joined from users; deleted actors surface as “System”.
              </p>
            </>
          )}
        </div>
      )}

      {tab === 'ledger' && (
        <div className="space-y-3">
          {!ledgerData ? (
            <div className="bg-white border border-slate-200 rounded-xl px-5 py-10 text-center text-sm text-slate-600">
              {loading ? 'Loading approval ledger…' : 'No approval ledger data available.'}
            </div>
          ) : (
            <>
              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px]">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="text-left font-medium px-4 py-2.5">Time</th>
                        <th className="text-left font-medium px-3 py-2.5">Student</th>
                        <th className="text-left font-medium px-3 py-2.5">Actor</th>
                        <th className="text-left font-medium px-3 py-2.5">Role</th>
                        <th className="text-left font-medium px-3 py-2.5">Action</th>
                        <th className="text-left font-medium px-3 py-2.5">Record</th>
                        <th className="text-left font-medium px-3 py-2.5">Transition</th>
                        <th className="text-left font-medium px-3 py-2.5">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ledgerData.actions.length === 0 && (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                            No ledger rows match the current filters.
                          </td>
                        </tr>
                      )}
                      {ledgerData.actions.map((row) => (
                        <tr key={row.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{fmtDateTime(row.created_at)}</td>
                          <td className="px-3 py-2.5">
                            {row.enrollment_number ? (
                              <>
                                <div className="font-semibold text-slate-800">{row.enrollment_number}</div>
                                <div className="text-[10px] text-slate-400">{row.student_name}</div>
                              </>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700">
                            <div className="font-medium">{row.actor_name ?? 'System'}</div>
                            {row.actor_username && <div className="text-[10px] text-slate-400">@{row.actor_username}</div>}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{roleLabel(row.actor_role)}</td>
                          <td className="px-3 py-2.5"><ActionBadge action={row.action} /></td>
                          <td className="px-3 py-2.5 text-slate-600">{row.record_type}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className="text-slate-500">{row.entry_stage ? row.entry_stage.replace(/_/g, ' ') : '—'}</span>
                            <span className="mx-1 text-slate-300">→</span>
                            <span className="font-medium text-slate-800">{row.exit_stage ? row.exit_stage.replace(/_/g, ' ') : '—'}</span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-500 max-w-[240px]">
                            <div className="truncate" title={row.reason ?? ''}>{row.reason ?? '—'}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <Pager pagination={ledgerData.pagination} loading={loading} onPage={setPage} pageSize={pageSize} onPageSize={(n) => { setPageSize(n); setPage(1); }} />
              <p className="text-[10px] text-slate-400">
                The ledger stores the exact entry and exit stage of every workflow action. It is written inside the same
                transaction as the stage change, so a recorded action always matches a real transition.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
};

const Pager: React.FC<{
  pagination: Pagination;
  loading: boolean;
  pageSize: number;
  onPage: (next: number) => void;
  onPageSize: (next: number) => void;
}> = ({ pagination, loading, pageSize, onPage, onPageSize }) => (
  <div className="flex flex-wrap items-center justify-between gap-2">
    <div className="text-[11px] text-slate-500">
      Page {pagination.page} of {Math.max(1, pagination.pages)} ·{' '}
      {pagination.total === 0
        ? '0 rows'
        : `${(pagination.page - 1) * pagination.limit + 1}–${Math.min(
            pagination.page * pagination.limit,
            pagination.total
          )} of ${pagination.total}`}
    </div>
    <div className="flex items-center gap-2">
      <select
        value={pageSize}
        onChange={(e) => onPageSize(Number(e.target.value))}
        className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
      >
        <option value={25}>25 / page</option>
        <option value={50}>50 / page</option>
        <option value={100}>100 / page</option>
      </select>
      <button
        onClick={() => onPage(Math.max(1, pagination.page - 1))}
        disabled={pagination.page <= 1 || loading}
        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg px-2.5 py-1.5"
      >
        <ChevronLeft size={13} /> Previous
      </button>
      <button
        onClick={() => onPage(pagination.page + 1)}
        disabled={pagination.page >= pagination.pages || loading}
        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg px-2.5 py-1.5"
      >
        Next <ChevronRight size={13} />
      </button>
    </div>
  </div>
);

export default HodAuditPage;
