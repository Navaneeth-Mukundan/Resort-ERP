'use client';

import type { ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { Card, CardEyebrow } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { ProgressBar } from './progress-bar';
import { Sparkline } from './sparkline';

export interface StatCardProps {
  label: string;
  /** Pre-formatted display value. */
  value: string;
  /** Percentage change vs the previous period, e.g. 12.4 or -3. */
  delta?: number;
  deltaLabel?: string;
  /** Which direction is good news. A falling outstanding balance or expense is `down`. */
  goodWhen?: 'up' | 'down';
  /** Optional thin progress bar (0 to 100), e.g. progress to a target. */
  progress?: { value: number; label: string };
  /** Optional two-column sub-stats under a hairline. */
  subStats?: { label: string; value: ReactNode }[];
  sparkline?: number[];
  /** Right-aligned content in the header (icon button, period pill). */
  action?: ReactNode;
  className?: string;
}

/** Label (small, muted) → big KPI number → delta chip → optional progress → optional sub-stats. */
export function StatCard({
  label,
  value,
  delta,
  deltaLabel,
  goodWhen = 'up',
  progress,
  subStats,
  sparkline,
  action,
  className,
}: StatCardProps) {
  const t = useTranslations('kit.statCard');
  const format = useFormatter();
  const reduce = useReducedMotion();
  const up = (delta ?? 0) >= 0;
  const good = up === (goodWhen === 'up');
  const DeltaIcon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <Card className={cn('flex flex-col gap-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <CardEyebrow>{label}</CardEyebrow>
        {action}
      </div>
      <div className="flex items-end justify-between gap-4">
        <div className="relative min-h-10">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.p
              key={value}
              initial={reduce ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reduce ? undefined : { opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="font-display text-kpi tabular-nums text-ink"
            >
              {value}
            </motion.p>
          </AnimatePresence>
        </div>
        {sparkline ? <Sparkline data={sparkline} /> : null}
      </div>
      {delta !== undefined ? (
        <p className="flex items-center gap-2 text-caption">
          <span
            className={cn(
              'inline-flex items-center gap-1 rounded-full px-2.5 py-1 tabular-nums',
              good ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger',
            )}
          >
            <DeltaIcon className="size-3.5" aria-hidden />
            <bdi>
              {format.number(delta / 100, {
                style: 'percent',
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
                signDisplay: 'exceptZero',
              })}
            </bdi>
          </span>
          <span className="text-faint">{deltaLabel ?? t('vsLastPeriod')}</span>
        </p>
      ) : null}
      {progress ? <ProgressBar value={progress.value} label={progress.label} /> : null}
      {subStats ? (
        <dl className="grid grid-cols-2 border-t border-default pt-4">
          {subStats.map((s, i) => (
            <div key={s.label} className={cn(i % 2 === 1 && 'border-s border-default ps-4')}>
              <dt className="text-caption text-muted">{s.label}</dt>
              <dd className="font-display text-kpi-sm tabular-nums text-ink">{s.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </Card>
  );
}
