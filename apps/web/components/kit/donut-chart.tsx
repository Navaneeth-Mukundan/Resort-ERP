'use client';

import type { ReactNode } from 'react';
import { useFormatter } from 'next-intl';
import { useReducedMotion } from 'motion/react';
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts';
import { chartColors } from '@/lib/theme/tokens';

export interface DonutDatum {
  name: string;
  value: number;
  /** CSS color (token variable). Falls back to the chart palette by index. */
  color?: string;
}

export interface DonutChartProps {
  data: DonutDatum[];
  /** Shown in the ring's center (e.g. a total). */
  center?: ReactNode;
}

/** Thick ring with rounded segment ends and gaps; legend with colored dots below. */
export function DonutChart({ data, center }: DonutChartProps) {
  const format = useFormatter();
  const reduce = useReducedMotion();
  const total = data.reduce((sum, d) => sum + d.value, 0) || 1;
  return (
    <div className="flex h-full flex-col gap-4">
      <div className="relative min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius="68%"
              outerRadius="100%"
              paddingAngle={2}
              cornerRadius={4}
              stroke="none"
              startAngle={90}
              endAngle={-270}
              isAnimationActive={!reduce}
              animationDuration={300}
            >
              {data.map((d, i) => (
                <Cell key={d.name} fill={d.color ?? chartColors[i % chartColors.length]} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        {center ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            {center}
          </div>
        ) : null}
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-2">
        {data.map((d, i) => (
          <li key={d.name} className="flex items-center gap-2 text-small text-muted">
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: d.color ?? chartColors[i % chartColors.length] }}
            />
            <span className="truncate">{d.name}</span>
            <span className="ms-auto tabular-nums text-ink">{format.number(Math.round((d.value / total) * 100) / 100, { style: 'percent' })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
