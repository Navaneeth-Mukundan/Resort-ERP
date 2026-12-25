'use client';

import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Card, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

export interface ChartCardProps {
  title: string;
  /** Period choices (stable value + translated label); shows a dropdown pill on the end side. */
  periods?: { value: string; label: string }[];
  period?: string;
  onPeriodChange?: (period: string) => void;
  /** Extra end-side controls (used when there is no period pill). */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Height class of the chart area. */
  chartClassName?: string;
}

/** Title on the start side, period pill on the end side, chart below. */
export function ChartCard({
  title,
  periods,
  period,
  onPeriodChange,
  actions,
  children,
  className,
  chartClassName = 'h-64',
}: ChartCardProps) {
  return (
    <Card className={cn('flex flex-col gap-5', className)}>
      <div className="flex items-center justify-between gap-4">
        <CardTitle>{title}</CardTitle>
        {periods && period && onPeriodChange ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary" size="sm">
                {periods.find((p) => p.value === period)?.label ?? period}
                <ChevronDown className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {periods.map((p) => (
                <DropdownMenuItem key={p.value} onSelect={() => onPeriodChange(p.value)}>
                  {p.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          actions
        )}
      </div>
      <div className={chartClassName}>{children}</div>
    </Card>
  );
}
