import React from 'react';
import { CheckCircle2, Clock, AlertTriangle, Check, X, Minus } from 'lucide-react';

interface StatusBadgeProps {
  status: string;
  size?: 'sm' | 'md';
  showIcon?: boolean;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, size = 'md', showIcon = true }) => {
  const norm = (status || '').toUpperCase().trim();
  const px = size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs';

  if (norm === 'CLEARED' || norm === 'NO DUES CLEARED') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 rounded-full ${px}`}>
        {showIcon && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
        {status}
      </span>
    );
  }

  if (norm === 'PENDING') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-semibold bg-amber-50 text-amber-700 border border-amber-200/80 rounded-full ${px}`}>
        {showIcon && <Clock className="w-3.5 h-3.5 text-amber-600" />}
        {status}
      </span>
    );
  }

  if (norm === 'EXTRA ASSIGNMENT REQUIRED' || norm === 'EXTRA_ASSIGNMENT_REQUIRED' || norm === 'EXTRA ASSIGNMENT') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-semibold bg-rose-50 text-rose-700 border border-rose-200/80 rounded-full ${px}`}>
        {showIcon && <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />}
        {norm.includes('EXTRA ASSIGNMENT REQUIRED') ? 'Extra Assignment' : status}
      </span>
    );
  }

  if (norm === 'PRESENT') {
    return (
      <span className={`inline-flex items-center gap-1 font-semibold bg-emerald-100/90 text-emerald-800 rounded-full ${px}`}>
        {showIcon && <Check className="w-3 h-3 text-emerald-700" />}
        Present
      </span>
    );
  }

  if (norm === 'ABSENT') {
    return (
      <span className={`inline-flex items-center gap-1 font-semibold bg-rose-100/90 text-rose-800 rounded-full ${px}`}>
        {showIcon && <X className="w-3 h-3 text-rose-700" />}
        Absent
      </span>
    );
  }

  if (norm === 'LEAVE') {
    return (
      <span className={`inline-flex items-center gap-1 font-semibold bg-blue-100/90 text-blue-800 rounded-full ${px}`}>
        {showIcon && <Minus className="w-3 h-3 text-blue-700" />}
        Leave
      </span>
    );
  }

  if (norm === 'ACTIVE') {
    return (
      <span className={`inline-flex items-center gap-1 font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full ${px}`}>
        Active
      </span>
    );
  }

  if (norm === 'INACTIVE') {
    return (
      <span className={`inline-flex items-center gap-1 font-medium bg-slate-100 text-slate-600 rounded-full ${px}`}>
        Inactive
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center gap-1 font-medium bg-slate-100 text-slate-700 rounded-full ${px}`}>
      {status}
    </span>
  );
};

export default StatusBadge;
