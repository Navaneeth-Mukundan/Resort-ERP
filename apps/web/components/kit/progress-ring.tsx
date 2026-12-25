import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

const strokes = {
  accent: 'stroke-accent',
  lavender: 'stroke-lavender',
  coral: 'stroke-coral',
  mint: 'stroke-chart-4',
  sky: 'stroke-chart-5',
} as const;

export interface ProgressRingProps {
  /** 0 to 100. */
  value: number;
  tone?: keyof typeof strokes;
  label: string;
  className?: string;
}

/** 44px ring with the percentage inside (e.g. occupancy per unit type). */
export function ProgressRing({ value, tone = 'accent', label, className }: ProgressRingProps) {
  const t = useTranslations('kit.progressRing');
  const pct = Math.max(0, Math.min(100, value));
  const r = 18;
  const c = 2 * Math.PI * r;
  return (
    <div
      role="img"
      aria-label={t('label', { label, pct: Math.round(pct) / 100 })}
      className={cn('relative size-11 shrink-0', className)}
    >
      <svg viewBox="0 0 44 44" className="size-full -rotate-90">
        <circle cx="22" cy="22" r={r} fill="none" strokeWidth="4" className="stroke-surface-3" />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          className={cn('transition-all duration-slow ease-standard', strokes[tone])}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-caption tabular-nums text-ink">
        {Math.round(pct)}
      </span>
    </div>
  );
}
