'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatAed } from '@resort/shared';
import type { CalendarBar } from '@resort/shared';
import { BookingSourceLabel, BookingStatusBadge } from '@/components/bookings/badges';
import { formatDay } from '@/lib/dates';

const WIDTH = 288;

/** The summary that floats next to a booking bar while the pointer rests on it. */
export function BarHoverCard({ bar, x, y }: { bar: CalendarBar; x: number; y: number }) {
  const t = useTranslations('reservations.hover');
  const locale = useLocale();
  const left = typeof window === 'undefined' ? x : Math.min(x + 16, window.innerWidth - WIDTH - 16);
  const top = typeof window === 'undefined' ? y : Math.min(y + 16, window.innerHeight - 220);
  return (
    <div role="tooltip" className="pointer-events-none fixed z-popover space-y-3 rounded-card border border-default bg-surface p-4 shadow-overlay" style={{ left, top, width: WIDTH }}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-body-strong text-ink">{bar.guestName}</p>
          <p className="text-caption tabular-nums text-muted">{bar.confirmationNo}</p>
        </div>
        <BookingStatusBadge status={bar.status} />
      </div>
      <dl className="space-y-1.5 text-small">
        <div className="flex justify-between gap-3"><dt className="text-muted">{t('stay')}</dt><dd className="tabular-nums text-ink">{t('range', { arrival: formatDay(bar.arrival, locale), departure: formatDay(bar.departure, locale) })}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">{t('nights')}</dt><dd className="text-ink">{t('nightsValue', { count: bar.nights })}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">{t('guests')}</dt><dd className="text-ink">{t('guestsValue', { adults: bar.adults, children: bar.children })}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">{t('source')}</dt><dd><BookingSourceLabel source={bar.source} className="text-ink" /></dd></div>
        {bar.groupName ? <div className="flex justify-between gap-3"><dt className="text-muted">{t('group')}</dt><dd className="truncate text-ink">{t('groupValue', { name: bar.groupName, count: bar.unitCount })}</dd></div> : null}
        <div className="flex justify-between gap-3 border-t border-default pt-1.5"><dt className="text-muted">{t('total')}</dt><dd className="tabular-nums text-ink">{formatAed(bar.total)}</dd></div>
        {bar.balance > 0 ? <div className="flex justify-between gap-3"><dt className="text-muted">{t('balance')}</dt><dd className="tabular-nums text-warning">{formatAed(bar.balance)}</dd></div> : null}
      </dl>
    </div>
  );
}
