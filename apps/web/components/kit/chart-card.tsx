import type { ReactNode } from 'react';
import { Card, CardEyebrow, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export interface ChartCardProps {
  title: string;
  eyebrow?: string;
  /** Right-aligned controls (range picker, legend toggle). */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** A card frame for Recharts content. Charts read colors only from chart tokens. */
export function ChartCard({ title, eyebrow, actions, children, className }: ChartCardProps) {
  return (
    <Card className={cn('flex flex-col gap-4', className)}>
      <div className="flex items-start justify-between gap-4">
        <div>
          {eyebrow ? <CardEyebrow className="mb-1">{eyebrow}</CardEyebrow> : null}
          <CardTitle>{title}</CardTitle>
        </div>
        {actions}
      </div>
      <div className="h-64">{children}</div>
    </Card>
  );
}
