'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowLeftRight, FileSignature, LogIn, LogOut, RotateCcw } from 'lucide-react';
import { DEFAULT_TIMEZONE } from '@resort/shared';
import type { BookingRecord, BookingUnitRecord } from '@resort/shared';
import { useStamp } from '@/components/bookings/use-stamp';
import { Button } from '@/components/ui/button';
import { useSession } from '@/lib/auth/session';
import { formatDay, todayString } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import type { StayTarget } from './stay-dialogs';

/** On the booking page: where one unit is in its stay, what the front desk noted, and the next action. */
export function StayInfo({ booking, line, slug, canEdit, onAction }: { booking: BookingRecord; line: BookingUnitRecord; slug: string; canEdit: boolean; onAction: (target: StayTarget) => void }) {
  const t = useTranslations('frontDesk');
  const locale = useLocale();
  const stamp = useStamp();
  const { can } = useSession();
  const s = line.stay;
  const open = booking.status === 'confirmed' || booking.status === 'checked_in';
  if (!open && !s) return null;
  const act = (kind: StayTarget['kind']) => () => onAction({ kind, bookingId: booking.id, lineId: line.lineId });
  const edit = open && canEdit;
  // A mistake can be taken back on the day it was made.
  const last = s?.checkedOutAt ?? s?.checkedInAt;
  const canUndo = Boolean(last) && can('bookings.undoStay') && todayString(DEFAULT_TIMEZONE, new Date(last!)) === todayString(DEFAULT_TIMEZONE) && (s!.checkedOutAt !== null || s!.moves.length === 0);
  const lines = [
    ...(s?.checkedInAt ? [t('info.checkedIn', { at: stamp(s.checkedInAt), by: s.checkedInBy })] : []),
    ...(s?.keyNumber ? [t('info.key', { key: s.keyNumber })] : []),
    ...(s?.guests.length ? [t('info.with', { names: s.guests.map((g) => g.name).join(', ') })] : []),
    ...(s?.moves ?? []).map((m) => {
      const move = { from: m.fromUnitName, to: m.toUnitName, day: formatDay(m.date, locale), by: m.by };
      return m.reason ? t('info.movedReason', { ...move, reason: m.reason }) : t('info.moved', move);
    }),
    ...(s?.checkedOutAt ? [t('info.checkedOut', { at: stamp(s.checkedOutAt), by: s.checkedOutBy })] : []),
  ];
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-panel bg-surface-2 p-4">
      <div className="min-w-0 space-y-1 text-small">
        <p className="text-body-strong text-ink">{t(`states.${line.stayState}`)}</p>
        {lines.map((x) => <p key={x} className="text-muted">{x}</p>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" size="sm" asChild>
          <Link href={`${propertyPath(slug, `bookings/${booking.id}/registration`)}?unit=${line.lineId}`}><FileSignature className="size-4" aria-hidden />{t('actions.card')}</Link>
        </Button>
        {canUndo ? <Button variant="ghost" size="sm" onClick={act('undo')}><RotateCcw className="size-4 rtl:-scale-x-100" aria-hidden />{line.stayState === 'checked_out' ? t('actions.undoCheckOut') : t('actions.undoCheckIn')}</Button> : null}
        {edit && line.stayState === 'expected' && line.arrival <= todayString() ? <Button size="sm" onClick={act('checkIn')}><LogIn className="size-4 rtl:rotate-180" aria-hidden />{t('actions.checkIn')}</Button> : null}
        {edit && line.stayState === 'in_house' ? (
          <>
            <Button variant="outline" size="sm" onClick={act('move')}><ArrowLeftRight className="size-4" aria-hidden />{t('actions.move')}</Button>
            <Button size="sm" onClick={act('checkOut')}><LogOut className="size-4 rtl:rotate-180" aria-hidden />{t('actions.checkOut')}</Button>
          </>
        ) : null}
      </div>
    </div>
  );
}
