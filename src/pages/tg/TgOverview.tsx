import React, { useCallback, useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, CheckCircle2, Clock, FileSpreadsheet, Loader2,
  RefreshCw, Users, Wallet, XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

/* TG overview — every figure is an aggregate over the central database.
 * Pure Sem 7 TGs render the dedicated Sem7TgOverview console automatically. */

interface TgOverviewResponse {
  session_id: string;
  semesters?: number[];
  sections: Array<{ id: string; name: string; students: number; entered: number }>;
  explicit_students: number;
  totals: {
    students: number;
    data_complete: number;
    data_partial: number;
    data_missing: number;
    data_entered: number;
    fees_cleared: number;
    outstanding: number;
    total_dues: number;
    avg_erp_pct: number | null;
    with_remarks: number;
    tg_stages: Record<string, number>;
    faculty_stages: Record<string, number>;
  };
}

const Stat: React.FC<{
  label: string;
  value: React.ReactNode;
  icon: React.ElementType;
  tone?: string;
}> = ({ label, value, icon: Icon, tone }) => (
  <div className="bg-white border border-slate-200 rounded-xl px-4 py-3.5 flex items-center gap-3">
    <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${tone ?? 'bg-slate-100 text-slate-600'}`}>
      <Icon size={17} />
    </div>
    <div>
      <div className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">{label}</div>
      <div className="text-xl font-semibold text-slate-900 leading-tight">{value}</div>
    </div>
  </div>
);

function pct(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

function money(value: number): string {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value);
}

const STAGE_LABELS: Record<string, string> = {
  NOT_STARTED: 'Not started',
  PENDING_VERIFICATION: 'Pending verification',
  VERIFIED: 'Verified',
  RETURNED_FOR_CORRECTION: 'Returned for correction',
  FORWARDED: 'Forwarded',
  BLOCKED: 'Blocked',
  DATA_PENDING: 'Data pending',
  DATA_AVAILABLE: 'Data available',
};

function stageLabel(stage: string): string {
  return STAGE_LABELS[stage] ?? stage.replace(/_/g, ' ').toLowerCase();
}

export const TgOverview: React.FC = () => {
  const { user } = useAuth();
  const [data, setData] = useState<TgOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const suffix = forceRefresh ? '?refresh=1' : '';
      setData(await api.get<TgOverviewResponse>(`/api/tg/overview${suffix}`));
    } catch (err: any) {
      setError(err?.message || 'Could not load the TG overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const totals = data?.totals;

  // Dedicated separate /tg/sem7 route for 7th Sem TGs (e.g. Ms. Ruchi Jain)
  if (data?.semesters && data.semesters.includes(7) && !data.semesters.includes(5)) {
    return <Navigate to="/tg/sem7" replace />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">
            TG Workspace {user?.fullName ? `· ${user.fullName}` : ''}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Teacher Guardian view · {totals?.students ?? 0} assigned student(s) · dues and ERP attendance
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/tg/students"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3.5 py-2"
          >
            <Users size={15} /> Students
          </Link>
          <Link
            to="/tg/excel"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3.5 py-2"
          >
            <FileSpreadsheet size={15} /> TG Excel Sync
          </Link>
          <button
            onClick={() => void load(true)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-lg px-3 py-2"
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-4 py-3 text-xs">
          <AlertTriangle size={15} className="mt-0.5" /> {error}
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-10 justify-center">
          <Loader2 size={16} className="animate-spin" /> Loading TG aggregates…
        </div>
      ) : !data ? (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-10 text-center">
          <Users size={24} className="mx-auto text-slate-300" />
          <p className="text-sm text-slate-600 mt-2">No TG data available.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Assigned students" value={totals?.students ?? 0} icon={Users} tone="bg-blue-50 text-blue-600" />
            <Stat label="Data complete" value={totals?.data_complete ?? 0} icon={CheckCircle2} tone="bg-emerald-50 text-emerald-600" />
            <Stat label="Partial" value={totals?.data_partial ?? 0} icon={Clock} tone="bg-amber-50 text-amber-600" />
            <Stat label="Missing" value={totals?.data_missing ?? 0} icon={XCircle} tone="bg-rose-50 text-rose-600" />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Fees cleared" value={totals?.fees_cleared ?? 0} icon={CheckCircle2} tone="bg-emerald-50 text-emerald-600" />
            <Stat label="With outstanding dues" value={totals?.outstanding ?? 0} icon={AlertTriangle} tone="bg-rose-50 text-rose-600" />
            <Stat label="Total dues (₹)" value={money(totals?.total_dues ?? 0)} icon={Wallet} tone="bg-slate-100 text-slate-600" />
            <Stat
              label="Avg ERP attendance"
              value={totals?.avg_erp_pct === null || totals?.avg_erp_pct === undefined ? '—' : `${totals.avg_erp_pct}%`}
              icon={Clock}
              tone="bg-indigo-50 text-indigo-600"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-4">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">Sections in my TG scope</h2>
              {data.sections.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No TG section is assigned to you. Explicit student assignments, if any, are counted below.
                </p>
              ) : (
                <div className="space-y-3">
                  {data.sections.map((s) => (
                    <div key={s.id}>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-medium text-slate-800">Section {s.name}</span>
                        <span className="text-slate-500">{s.entered} of {s.students} students have TG data</span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div className="bg-blue-500 h-full" style={{ width: `${pct(s.entered, s.students)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {data.explicit_students > 0 && (
                <p className="text-[11px] text-slate-500 mt-3">
                  Student-wise TG scope active: strictly showing your {data.explicit_students} assigned student(s).
                </p>
              )}
              <div className="mt-4 pt-3 border-t border-slate-100">
                <Link
                  to="/tg/students"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800"
                >
                  Open student roster <ArrowRight size={13} />
                </Link>
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-4">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">TG clearance stages</h2>
              {Object.keys(totals?.tg_stages ?? {}).length === 0 ? (
                <p className="text-xs text-slate-400">No TG clearance rows yet.</p>
              ) : (
                <ul className="space-y-1.5">
                  {Object.entries(totals?.tg_stages ?? {}).sort((a, b) => b[1] - a[1]).map(([stage, n]) => (
                    <li key={stage} className="flex items-center justify-between text-xs">
                      <span className="text-slate-600">{stageLabel(stage)}</span>
                      <span className="font-semibold text-slate-900">{n}</span>
                    </li>
                  ))}
                </ul>
              )}
              {Object.keys(totals?.faculty_stages ?? {}).length > 0 && (
                <>
                  <h3 className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mt-4 mb-1.5">
                    Subject clearance stages
                  </h3>
                  <ul className="space-y-1">
                    {Object.entries(totals?.faculty_stages ?? {}).sort((a, b) => b[1] - a[1]).map(([stage, n]) => (
                      <li key={stage} className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">{stageLabel(stage)}</span>
                        <span className="font-medium text-slate-800">{n}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>

          <p className="text-[10px] text-slate-400">
            Completeness means the TG record has fees status, ERP attendance totals and all four dues columns.
            Partial rows exist but are missing at least one field. Missing means no TG record yet.
            {totals && totals.with_remarks > 0 ? ` ${totals.with_remarks} student(s) have TG remarks.` : ''}
          </p>
        </>
      )}
    </div>
  );
};

export default TgOverview;
