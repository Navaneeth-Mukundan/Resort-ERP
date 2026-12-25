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

const config: Record<BookingStatus, { label: string; icon: LucideIcon; className: string }> = {
  confirmed: { label: 'Confirmed', icon: CheckCircle2, className: 'bg-primary-soft text-primary' },
  tentative: { label: 'Tentative', icon: CircleDashed, className: 'bg-info-soft text-info' },
  'checked-in': { label: 'Checked in', icon: DoorOpen, className: 'bg-success-soft text-success' },
  'checked-out': { label: 'Checked out', icon: DoorClosed, className: 'bg-surface-3 text-muted' },
  'no-show': { label: 'No-show', icon: EyeOff, className: 'bg-warning-soft text-warning' },
  cancelled: { label: 'Cancelled', icon: Ban, className: 'bg-danger-soft text-danger line-through' },
  blocked: { label: 'Out of order', icon: Wrench, className: 'bg-hatched text-muted' },
};

/** Booking status: color is always paired with an icon and a label. */
export function StatusBadge({ status, className }: { status: BookingStatus; className?: string }) {
  const { label, icon: Icon, className: tone } = config[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-caption',
        tone,
        className,
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {label}
    </span>
  );
}
