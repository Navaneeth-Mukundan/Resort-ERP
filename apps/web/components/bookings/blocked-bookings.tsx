'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { AffectedBooking } from '@resort/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { isApiError } from '@/lib/api/errors';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { BookingStatusBadge } from './badges';

/** The bookings a 409 names when a unit still has guests booked, or null for any other error. */
export function blockedBookings(error: unknown): AffectedBooking[] | null {
  if (!isApiError(error) || error.code !== 'conflict') return null;
  const list = (error.details as { bookings?: AffectedBooking[] } | undefined)?.bookings;
  return Array.isArray(list) && list.length > 0 ? list : null;
}

/**
 * Units with confirmed or in-house bookings cannot be deleted or taken out of service. `report` opens a dialog that
 * lists those bookings (true when it did), so the caller only toasts for other errors.
 */
export function useBlockedBookings(slug: string): { report: (error: unknown) => boolean; dialog: ReactNode } {
  const t = useTranslations('units.blocked');
  const locale = useLocale();
  const [list, setList] = useState<AffectedBooking[] | null>(null);
  const report = (error: unknown): boolean => {
    const found = blockedBookings(error);
    if (found) setList(found);
    return Boolean(found);
  };
  const dialog = (
    <Dialog open={list !== null} onOpenChange={(o) => !o && setList(null)}>
      <DialogContent className="max-w-xl">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text', { count: list?.length ?? 0 })}</DialogDescription>
        <ul className="mt-6 divide-y divide-default rounded-card border border-default">
          {(list ?? []).map((b) => (
            <li key={`${b.id}-${b.unitName}`} className="flex flex-wrap items-center justify-between gap-3 p-3 text-small">
              <div className="min-w-0">
                <Link href={propertyPath(slug, `bookings/${b.id}`)} className="text-body-strong text-ink underline-offset-2 hover:underline">
                  {b.confirmationNo}
                </Link>
                <p className="text-muted">{t('row', { guest: b.guestName, unit: b.unitName, arrival: formatDay(b.arrival, locale), departure: formatDay(b.departure, locale) })}</p>
              </div>
              <BookingStatusBadge status={b.status} />
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button onClick={() => setList(null)}>{t('close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { report, dialog };
}
