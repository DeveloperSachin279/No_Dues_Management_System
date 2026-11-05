import React from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';

interface TrendPoint {
  date: string;
  pct: number;
}

interface AttendanceTrendChartProps {
  data?: TrendPoint[];
  currentPct?: number;
  currentDate?: string;
  height?: number;
}

const defaultData: TrendPoint[] = [
  { date: '20 Sep', pct: 83.3 },
  { date: '22 Sep', pct: 88.3 },
  { date: '24 Sep', pct: 81.6 },
  { date: '26 Sep', pct: 86.6 },
  { date: '28 Sep', pct: 80.0 },
  { date: '30 Sep', pct: 83.3 },
  { date: '02 Oct', pct: 90.0 },
  { date: '04 Oct', pct: 86.7 },
];

export const AttendanceTrendChart: React.FC<AttendanceTrendChartProps> = ({
  data = defaultData,
  currentPct = 86.7,
  currentDate = '04 Oct 2026',
  height = 180,
}) => {
  return (
    <div className="w-full">
      <div className="flex items-center justify-between mb-3">
        <h4 className="text-sm font-semibold text-slate-800">Attendance Trend (Last Classes)</h4>
        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
          {currentPct}% on {currentDate}
        </span>
      </div>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
            <XAxis
              dataKey="date"
              tickLine={false}
              axisLine={{ stroke: '#e2e8f0' }}
              tick={{ fontSize: 11, fill: '#64748b' }}
            />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tickFormatter={(v) => `${v}%`}
              tickLine={false}
              axisLine={{ stroke: '#e2e8f0' }}
              tick={{ fontSize: 10, fill: '#64748b' }}
            />
            <Tooltip
              formatter={(val: any) => [`${Number(val).toFixed(1)}%`, 'Attendance']}
              contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '8px', color: '#fff', fontSize: '12px' }}
            />
            <Line
              type="monotone"
              dataKey="pct"
              stroke="#2563eb"
              strokeWidth={2.5}
              dot={{ r: 3, fill: '#2563eb' }}
              activeDot={{ r: 5 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default AttendanceTrendChart;
