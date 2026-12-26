'use client';

import { useId, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { Bar, BarChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { chartTokens } from '@/lib/theme/tokens';

export interface BarDatum {
  label: string;
  value: number;
  /** A second measure beside it, in the same unit. Needs `names`. */
  second?: number;
}

export interface HatchedBarChartProps {
  data: BarDatum[];
  /** Text of the pill above the selected bar. */
  formatValue: (value: number) => string;
  /** Index of the initially selected bar. Defaults to the last one. */
  defaultActive?: number;
  /** Names of the two measures: shows a legend with the values of the active bars. */
  names?: { value: string; second: string };
}

interface BarShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  index?: number;
  /** Full-height band of this category, supplied by Recharts when `background` is set. */
  background?: { x?: number; y?: number; width?: number; height?: number };
}

const PILL_W = 84;

/**
 * Calm bar chart: hatched neutral bars, only the active bar is solid accent with a floating pill
 * showing its value. Hovering (or focusing, or tapping) any bar makes it the active one; the pill
 * stays on the last bar touched so it never disappears.
 */
export function HatchedBarChart({ data, formatValue, defaultActive, names }: HatchedBarChartProps) {
  const reduce = useReducedMotion();
  const patternId = `hatch-${useId().replace(/:/g, '')}`;
  const [active, setActive] = useState(defaultActive ?? data.length - 1);

  // A plain render function (not a component) so hover state changes never remount the bars.
  const renderBar = (props: BarShapeProps) => {
    const { x = 0, y = 0, width = 0, height = 0, index = 0, background } = props;
    const isActive = index === active;
    const bar = data[index];
    return (
      <g
        key={index}
        className="cursor-pointer outline-none"
        tabIndex={0}
        onMouseEnter={() => setActive(index)}
        onFocus={() => setActive(index)}
        onClick={() => setActive(index)}
      >
        {/* Transparent hit area over the whole category band, so empty space above a short bar still counts. */}
        <rect
          x={background?.x ?? x}
          y={background?.y ?? 0}
          width={background?.width ?? width}
          height={background?.height ?? y + height}
          fill="transparent"
        />
        <rect
          x={x}
          y={y}
          width={width}
          height={height}
          rx={Math.min(14, width / 2)}
          fill={isActive ? chartTokens.accent : `url(#${patternId})`}
        />
        {isActive && bar ? (
          <g pointerEvents="none">
            <rect
              x={x + width / 2 - PILL_W / 2}
              y={y - 38}
              width={PILL_W}
              height={28}
              rx={14}
              fill={chartTokens.accent}
            />
            <text
              x={x + width / 2}
              y={y - 20}
              textAnchor="middle"
              fill={chartTokens.accentFg}
              fontSize={12}
              fontWeight={600}
            >
              {formatValue(bar.value)}
            </text>
          </g>
        ) : null}
      </g>
    );
  };

  // The second measure is plain, so the two differ in more than color.
  const renderSecond = ({ x = 0, y = 0, width = 0, height = 0, index = 0 }: BarShapeProps) => (
    <rect key={index} x={x} y={y} width={width} height={height} rx={Math.min(14, width / 2)} fill={index === active ? chartTokens.text : chartTokens.stripe} onMouseEnter={() => setActive(index)} onClick={() => setActive(index)} />
  );

  const chart = (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 44, right: 28, left: 0, bottom: 0 }} barCategoryGap="22%">
        <defs>
          <pattern id={patternId} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="8" height="8" fill={chartTokens.track} />
            <line x1="0" y1="0" x2="0" y2="8" stroke={chartTokens.stripe} strokeWidth="2" />
          </pattern>
        </defs>
        <XAxis dataKey="label" stroke={chartTokens.stripe} tick={{ fill: chartTokens.axis, fontSize: 12 }} tickLine={false} />
        <YAxis hide domain={[0, 'dataMax']} />
        <Bar
          dataKey="value"
          maxBarSize={96}
          background={{ fill: 'transparent' }}
          shape={(props: unknown) => renderBar(props as BarShapeProps)}
          isAnimationActive={!reduce}
          animationDuration={300}
        />
        {names ? <Bar dataKey="second" maxBarSize={96} shape={(props: unknown) => renderSecond(props as BarShapeProps)} isAnimationActive={!reduce} animationDuration={300} /> : null}
      </BarChart>
    </ResponsiveContainer>
  );
  if (!names) return chart;
  const shown = data[active];
  return (
    <div className="flex h-full flex-col gap-2">
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-small" aria-live="polite">
        {([[names.value, shown?.value, 'bg-accent'], [names.second, shown?.second, 'bg-ink']] as const).map(([name, value, tone]) => (
          <div key={name} className="flex items-center gap-2">
            <span className={`size-2.5 rounded-full ${tone}`} aria-hidden />
            <dt className="text-muted">{name}</dt>
            <dd className="tabular-nums text-ink">{formatValue(value ?? 0)}</dd>
          </div>
        ))}
      </dl>
      <div className="min-h-0 flex-1">{chart}</div>
    </div>
  );
}
