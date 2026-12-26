'use client';

import { useBooking } from '@/lib/api/hooks/bookings';
import { CheckInDialog } from './check-in-dialog';
import { CheckOutDialog } from './check-out-dialog';
import { RoomMoveDialog } from './room-move-dialog';
import { UndoDialog } from './undo-dialog';

export interface StayTarget {
  kind: 'checkIn' | 'move' | 'checkOut' | 'undo';
  bookingId: string;
  lineId: string;
  /** Room move: the unit the guest was dragged to. */
  unitId?: string;
}

/** The check-in, room move or check-out dialog for one unit of a booking. Used by the front desk, the booking page and the calendar. */
export function StayDialogs({ target, propertyId, slug, onClose }: { target: StayTarget | null; propertyId: string; slug: string; onClose: () => void }) {
  const booking = useBooking(propertyId, target?.bookingId ?? '').data;
  const line = booking?.units.find((l) => l.lineId === target?.lineId);
  if (!target || !booking || !line) return null;
  const props = { booking, line, propertyId, slug, onClose };
  if (target.kind === 'checkIn') return <CheckInDialog {...props} />;
  if (target.kind === 'move') return <RoomMoveDialog {...props} unitId={target.unitId} />;
  if (target.kind === 'undo') return <UndoDialog {...props} />;
  return <CheckOutDialog {...props} />;
}
