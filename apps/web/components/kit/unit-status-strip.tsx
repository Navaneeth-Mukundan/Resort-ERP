import { cn } from '@/lib/utils';

export type UnitStatusKey = 'occupied' | 'vacant-clean' | 'vacant-dirty' | 'out-of-order';

export interface UnitStatusItem {
  status: UnitStatusKey;
  label: string;
  count: number;
}

const bar: Record<UnitStatusKey, string> = {
  occupied: 'bg-accent',
  'vacant-clean': 'bg-success',
  'vacant-dirty': 'bg-warning',
  'out-of-order': 'bg-hatched',
};

/** "Units now": a stacked bar plus counts for each unit status. */
export function UnitStatusStrip({ items, className }: { items: UnitStatusItem[]; className?: string }) {
  return (
    <div className={cn('space-y-4', className)}>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {items
          .filter((i) => i.count > 0)
          .map((i) => (
            <span key={i.status} className={cn('h-full', bar[i.status])} style={{ flexGrow: i.count }} />
          ))}
      </div>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {items.map((i) => (
          <li key={i.status} className="flex items-center gap-3 rounded-panel bg-surface-2 px-4 py-3">
            <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', bar[i.status])} />
            <div className="min-w-0">
              <p className="font-display text-kpi-sm tabular-nums text-ink">{i.count}</p>
              <p className="truncate text-caption text-muted">{i.label}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
