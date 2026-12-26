'use client';

import type { ReactNode } from 'react';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Skeleton } from '@/components/ui/skeleton';
import { useBusinessDay } from '@/lib/api/hooks/night-audit';

/** Pages of a property start once its business day is known, so none of them begins on the wrong "today". */
export function BusinessDayGate({ children }: { children: ReactNode }) {
  const day = useBusinessDay(useCurrentProperty()?.id ?? '');
  return day.isPending ? <Skeleton className="h-96 w-full" /> : children;
}
