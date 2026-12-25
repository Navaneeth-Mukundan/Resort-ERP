import { useTranslations } from 'next-intl';
import { Ban, CheckCircle2, CircleDashed, DoorClosed, DoorOpen, EyeOff, Wrench } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export const BOOKING_STATUSES = [
  'confirmed',
  'tentative',
  'checked-in',
  'checked-out',
  'no-show',
  'cancelled',
  'blocked',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

const config: Record<BookingStatus, { icon: LucideIcon; className: string }> = {
  confirmed: { icon: CheckCircle2, className: 'bg-accent-soft text-accent-text' },
  tentative: { icon: CircleDashed, className: 'bg-lavender-soft text-lavender' },
  'checked-in': { icon: DoorOpen, className: 'bg-success-soft text-success' },
  'checked-out': { icon: DoorClosed, className: 'bg-surface-3 text-muted' },
  'no-show': { icon: EyeOff, className: 'bg-warning-soft text-warning' },
  cancelled: { icon: Ban, className: 'bg-danger-soft text-danger line-through' },
  blocked: { icon: Wrench, className: 'bg-hatched text-muted' },
};

/** Booking status: soft background + strong text + icon, never color alone. */
export function StatusBadge({ status, className }: { status: BookingStatus; className?: string }) {
  const t = useTranslations('kit.status');
  const { icon: Icon, className: tone } = config[status];
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-caption', tone, className)}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {t(status)}
    </span>
  );
}
