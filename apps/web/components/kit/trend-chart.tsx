'use client';

import { useReducedMotion } from 'motion/react';
import { Area, AreaChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { chartTokens, chartTooltipStyle } from '@/lib/theme/tokens';

export interface TrendPoint {
  label: string;
  value: number;
  /** Second line of the tooltip. */
  detail?: string;
}

export interface TrendChartProps {
  /** Oldest first. The last point is the current one and gets the accent. */
  data: TrendPoint[];
  formatValue: (value: number) => string;
  /** Says what the chart shows to people who cannot see it. */
  label: string;
  /** Top of the scale when no value is higher. */
  max: number;
}

interface TipProps {
  active?: boolean;
  payload?: readonly { payload?: TrendPoint }[];
}

function Tip({ active, payload, formatValue }: TipProps & Pick<TrendChartProps, 'formatValue'>) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div style={chartTooltipStyle} className="px-3 py-2 text-caption shadow-overlay">
      <p className="text-muted">{point.label}</p>
      <p className="text-body-strong tabular-nums text-ink">{formatValue(point.value)}</p>
      {point.detail ? <p className="text-muted">{point.detail}</p> : null}
    </div>
  );
}

/** One calm neutral line over time on a soft fill; only the current point is accent. Hover shows the value of a day. */
export function TrendChart({ data, formatValue, label, max }: TrendChartProps) {
  const reduce = useReducedMotion();
  const last = data.at(-1);
  return (
    <div role="img" aria-label={label} className="h-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
          <XAxis dataKey="label" stroke={chartTokens.stripe} tick={{ fill: chartTokens.axis, fontSize: 12 }} tickLine={false} minTickGap={48} />
          <YAxis domain={[0, Math.max(max, ...data.map((d) => d.value))]} tickFormatter={formatValue} tickCount={3} width={44} axisLine={false} tickLine={false} tick={{ fill: chartTokens.axis, fontSize: 12 }} />
          <Tooltip content={(p) => <Tip {...(p as unknown as TipProps)} formatValue={formatValue} />} cursor={{ stroke: chartTokens.stripe }} />
          <Area type="monotone" dataKey="value" stroke={chartTokens.text} strokeWidth={2} fill={chartTokens.track} fillOpacity={0.6} activeDot={{ r: 5, fill: chartTokens.text, stroke: chartTokens.surface, strokeWidth: 2 }} isAnimationActive={!reduce} animationDuration={300} />
          {last ? <ReferenceDot x={last.label} y={last.value} r={6} fill={chartTokens.accent} stroke={chartTokens.surface} strokeWidth={2} /> : null}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
