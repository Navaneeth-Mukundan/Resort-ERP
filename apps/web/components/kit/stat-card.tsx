'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { Card, CardEyebrow } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { Sparkline } from './sparkline';

export interface StatCardProps {
  label: string;
  /** Pre-formatted display value (use MoneyText formatting upstream for money). */
  value: string;
  /** Percentage change vs the previous period, e.g. 12.4 or -3. */
  delta?: number;
  deltaLabel?: string;
  sparkline?: number[];
  /** Gold accent for a key KPI. */
  highlight?: boolean;
  className?: string;
}

/** Hero number in serif display. The value cross-fades only when it changes, never on load. */
export function StatCard({
  label,
  value,
  delta,
  deltaLabel = 'vs previous period',
  sparkline,
  highlight,
  className,
}: StatCardProps) {
  const reduce = useReducedMotion();
  const up = (delta ?? 0) >= 0;
  const DeltaIcon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <Card className={cn('relative flex flex-col gap-3 overflow-hidden', className)}>
      {highlight ? (
        <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-accent" />
      ) : null}
      <CardEyebrow>{label}</CardEyebrow>
      <div className="flex items-end justify-between gap-4">
        <div className="relative min-h-9">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.p
              key={value}
              initial={reduce ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reduce ? undefined : { opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="font-display text-display-num tabular-nums text-ink"
            >
              {value}
            </motion.p>
          </AnimatePresence>
        </div>
        {sparkline ? <Sparkline data={sparkline} /> : null}
      </div>
      {delta !== undefined ? (
        <p
          className={cn(
            'flex items-center gap-1 text-caption',
            up ? 'text-success' : 'text-danger',
          )}
        >
          <DeltaIcon className="size-3.5" aria-hidden />
          <span className="tabular-nums">
            {up ? '+' : '−'}
            {Math.abs(delta).toFixed(1)}%
          </span>
          <span className="text-faint">{deltaLabel}</span>
        </p>
      ) : null}
    </Card>
  );
}
