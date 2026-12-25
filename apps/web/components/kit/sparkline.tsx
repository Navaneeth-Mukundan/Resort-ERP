import { cn } from '@/lib/utils';

export interface SparklineProps {
  data: number[];
  className?: string;
  /** Accessible summary; sparklines are decorative otherwise. */
  label?: string;
}

/** Tiny dependency-free trend line in token colors. */
export function Sparkline({ data, className, label }: SparklineProps) {
  if (data.length < 2) return null;
  const w = 96;
  const h = 32;
  const pad = 2;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data.map((v, i) => {
    const x = pad + (i / (data.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return [x, y] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('h-8 w-20 shrink-0 overflow-visible', className)}
    >
      <path d={line} fill="none" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" className="stroke-accent" />
    </svg>
  );
}
