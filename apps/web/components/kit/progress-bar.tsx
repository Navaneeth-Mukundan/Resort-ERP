import { cn } from '@/lib/utils';

export interface ProgressBarProps {
  /** 0 to 100. */
  value: number;
  label?: string;
  className?: string;
}

/** Thin bar: track surface-3, fill accent; the value sits on the end side. */
export function ProgressBar({ value, label, className }: ProgressBarProps) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3"
      >
        <div className="h-full rounded-full bg-accent transition-all duration-slow ease-standard" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-caption tabular-nums text-ink">{Math.round(pct)}%</span>
    </div>
  );
}
