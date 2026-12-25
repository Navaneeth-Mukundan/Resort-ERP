import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface KeyValueItem {
  label: string;
  value: ReactNode;
}

export function KeyValueList({ items, className }: { items: KeyValueItem[]; className?: string }) {
  return (
    <dl className={cn('space-y-3', className)}>
      {items.map((item) => (
        <div key={item.label} className="flex items-baseline justify-between gap-6">
          <dt className="shrink-0 text-small text-muted">{item.label}</dt>
          <dd className="text-end text-small text-ink">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
