'use client';

import { useId, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { Bar, BarChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { chartTokens } from '@/lib/theme/tokens';

export interface BarDatum {
  label: string;
  value: number;
}

export interface HatchedBarChartProps {
  data: BarDatum[];
  /** Text of the pill above the selected bar. */
  formatValue: (value: number) => string;
  /** Index of the initially selected bar. Defaults to the last one. */
  defaultActive?: number;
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
export function HatchedBarChart({ data, formatValue, defaultActive }: HatchedBarChartProps) {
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

  return (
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
          background={{ fill: 'transparent' }}
          shape={(props: unknown) => renderBar(props as BarShapeProps)}
          isAnimationActive={!reduce}
          animationDuration={300}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
