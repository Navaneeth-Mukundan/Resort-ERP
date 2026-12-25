import { useTranslations } from 'next-intl';
import { Ban, BedDouble, CheckCircle2, Sparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { UnitStatus } from '@resort/shared';
import { cn } from '@/lib/utils';

const config: Record<UnitStatus, { icon: LucideIcon; className: string }> = {
  vacant_clean: { icon: CheckCircle2, className: 'bg-success-soft text-success' },
  vacant_dirty: { icon: Sparkles, className: 'bg-warning-soft text-warning' },
  occupied: { icon: BedDouble, className: 'bg-accent-soft text-accent-text' },
  out_of_order: { icon: Ban, className: 'bg-hatched text-muted' },
};

/** Cleaning and occupancy status: soft background, strong text and an icon, never colour alone. */
export function UnitStatusBadge({ status, className }: { status: UnitStatus; className?: string }) {
  const t = useTranslations('units.status');
  const { icon: Icon, className: tone } = config[status];
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-caption', tone, className)}>
      <Icon className="size-3.5" aria-hidden />
      {t(status)}
    </span>
  );
}
