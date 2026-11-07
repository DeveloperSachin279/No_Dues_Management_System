import React, { useState, useEffect } from 'react';
import { History, Search, ShieldCheck, Filter } from 'lucide-react';
import api from '../../api/client';

export const HODAuditLogs: React.FC = () => {
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterAction, setFilterAction] = useState('');

  const fetchLogs = async () => {
    setLoading(true);
    try {
      const data = await api.hod.getAuditLogs(150);
      setLogs(data);
    } catch (err) {
      console.error('Failed to load audit logs:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
  }, []);

  const filteredLogs = logs.filter(l => {
    const matchesSearch =
      l.user_name.toLowerCase().includes(search.toLowerCase()) ||
      l.action.toLowerCase().includes(search.toLowerCase()) ||
      l.entity.toLowerCase().includes(search.toLowerCase()) ||
      (l.reason && l.reason.toLowerCase().includes(search.toLowerCase()));

    const matchesAction = filterAction ? l.action === filterAction : true;
    return matchesSearch && matchesAction;
  });

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Institutional Audit Logs</h2>
          <p className="text-xs text-slate-500">Immutable ledger of academic records, attendance alterations, marks updates, and clearance shifts</p>
        </div>
        <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-semibold">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <span>Cryptographically Sealed & Immutable</span>
        </div>
      </div>

      {/* Filter / Search */}
      <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by action, user, or justification..."
            className="w-full pl-9 pr-4 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex items-center gap-2 text-xs">
          <select
            value={filterAction}
            onChange={(e) => setFilterAction(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-medium"
          >
            <option value="">All Actions</option>
            <option value="ATTENDANCE_SUBMIT">Attendance Submit</option>
            <option value="ATTENDANCE_EDIT">Attendance Edit</option>
            <option value="MST_UPDATE">MST Update</option>
            <option value="CRITERIA_CHANGE">Criteria Change</option>
            <option value="EXCEL_ATTENDANCE_IMPORT">Excel Import</option>
            <option value="USER_LOGIN">User Login</option>
          </select>

          <button
            onClick={fetchLogs}
            className="px-3 py-1.5 bg-slate-900 text-white font-semibold rounded-lg hover:bg-slate-800 transition-colors"
          >
            Refresh
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Action</th>
                <th>Actor</th>
                <th>Role</th>
                <th>Entity Target</th>
                <th>Prior Value</th>
                <th>Modified Value</th>
                <th>Justification</th>
              </tr>
            </thead>
            <tbody>
              {filteredLogs.map((log) => (
                <tr key={log.id}>
                  <td className="font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {new Date(log.created_at).toLocaleString()}
                  </td>
                  <td>
                    <span className="font-mono text-xs font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded">
                      {log.action}
                    </span>
                  </td>
                  <td className="font-semibold text-slate-800 text-xs">{log.user_name}</td>
                  <td>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                      {log.role}
                    </span>
                  </td>
                  <td className="font-mono text-xs text-slate-600">
                    {log.entity} #{log.entity_id}
                  </td>
                  <td className="text-xs text-rose-600 font-mono max-w-xs truncate">
                    {log.old_value || '-'}
                  </td>
                  <td className="text-xs text-emerald-600 font-mono max-w-xs truncate">
                    {log.new_value || '-'}
                  </td>
                  <td className="text-xs text-slate-600 max-w-xs truncate">
                    {log.reason || 'Routine operation'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

    </div>
  );
};

export default HODAuditLogs;
