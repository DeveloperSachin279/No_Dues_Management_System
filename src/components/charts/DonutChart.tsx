import React from 'react';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';

interface DonutData {
  name: string;
  value: number;
  color: string;
}

interface DonutChartProps {
  data: DonutData[];
  centerLabel?: string;
  centerSublabel?: string;
  height?: number;
}

export const DonutChart: React.FC<DonutChartProps> = ({
  data,
  centerLabel,
  centerSublabel,
  height = 180,
}) => {
  return (
    <div className="relative flex items-center justify-center" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Tooltip
            formatter={(value: any, name: any) => [`${value} students`, name]}
            contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '8px', color: '#fff', fontSize: '12px' }}
            itemStyle={{ color: '#fff' }}
          />
          <Pie
            data={data}
            innerRadius="65%"
            outerRadius="90%"
            paddingAngle={3}
            dataKey="value"
            stroke="none"
          >
            {data.map((entry, index) => (
              <Cell key={`cell-${index}`} fill={entry.color} />
            ))}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      {(centerLabel || centerSublabel) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          {centerLabel && (
            <span className="text-xl font-extrabold text-slate-900 tracking-tight leading-none">
              {centerLabel}
            </span>
          )}
          {centerSublabel && (
            <span className="text-xs font-medium text-slate-500 mt-0.5">
              {centerSublabel}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

export default DonutChart;
