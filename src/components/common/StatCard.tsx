import React from 'react';

interface StatCardProps {
  title: string;
  value: string | number;
  subValue?: string;
  subValueColor?: 'green' | 'amber' | 'red' | 'blue' | 'slate';
  icon: React.ReactNode;
  iconBg?: string;
  iconColor?: string;
}

export const StatCard: React.FC<StatCardProps> = ({
  title,
  value,
  subValue,
  subValueColor = 'slate',
  icon,
  iconBg = 'bg-blue-50',
  iconColor = 'text-blue-600',
}) => {
  const badgeColorClass = {
    green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    amber: 'bg-amber-50 text-amber-700 border-amber-200',
    red: 'bg-rose-50 text-rose-700 border-rose-200',
    blue: 'bg-blue-50 text-blue-700 border-blue-200',
    slate: 'bg-slate-100 text-slate-600 border-slate-200',
  }[subValueColor];

  return (
    <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs flex items-center justify-between transition-all hover:border-slate-300">
      <div className="space-y-1">
        <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">{title}</p>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-bold tracking-tight text-slate-900">{value}</span>
          {subValue && (
            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${badgeColorClass}`}>
              {subValue}
            </span>
          )}
        </div>
      </div>
      <div className={`w-12 h-12 rounded-xl ${iconBg} ${iconColor} flex items-center justify-center shrink-0`}>
        {icon}
      </div>
    </div>
  );
};

export default StatCard;
