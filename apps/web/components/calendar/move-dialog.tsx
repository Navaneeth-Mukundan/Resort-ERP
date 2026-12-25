'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { formatAed } from '@resort/shared';
import type { CalendarBar } from '@resort/shared';
import { PolicyText } from '@/components/bookings/booking-dialogs';
import { MoneyText } from '@/components/kit/money-text';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { bookingsApi, useAvailability, useBooking, useBookingMutation, usePreviewChange } from '@/lib/api/hooks/bookings';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { formatDay } from '@/lib/dates';
import type { DragMode, StayRange } from '@/lib/calendar/model';

export interface MoveRequest {
  bar: CalendarBar;
  mode: DragMode;
  stay: StayRange;
  /** Unit types, so a move to another type can pick a rate plan there. */
  fromTypeId: string;
  toTypeId: string;
  unitNames: Record<string, string>;
}

/**
 * Shown when a bar is dropped: what changes, the new price next to the old, the cancellation policy, and a conflict
 * message if the units are not free. Nothing is saved until the new total is confirmed.
 */
export function MoveDialog({ propertyId, request, onClose }: { propertyId: string; request: MoveRequest; onClose: () => void }) {
  const t = useTranslations('reservations.move');
  const tm = useTranslations('bookings.modify');
  const tp = useTranslations('bookings.price');
  const message = useApiErrorMessage();
  const locale = useLocale();
  const { bar, mode, stay, fromTypeId, toTypeId, unitNames } = request;
  const [applyCurrent, setApplyCurrent] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const typeChanged = fromTypeId !== toTypeId;
  const booking = useBooking(propertyId, bar.bookingId);
  const availability = useAvailability(propertyId, { arrival: stay.arrival, departure: stay.departure, adults: 1, children: 0, excludeBookingId: bar.bookingId }, typeChanged);
  const newPlan = availability.data?.types.find((x) => x.unitTypeId === toTypeId)?.plans;
  const planId = typeChanged ? (newPlan?.find((p) => p.stayOk) ?? newPlan?.[0])?.ratePlanId ?? null : null;
  const ready = Boolean(booking.data) && (!typeChanged || Boolean(availability.data));

  const input = ready
    ? {
        units: booking.data!.units.map((l) =>
          l.unitId === bar.unitId
            ? { unitId: stay.unitId, ratePlanId: typeChanged ? planId : l.ratePlanId, adults: l.adults, children: l.children, customRate: typeChanged ? null : l.customRate, arrival: stay.arrival, departure: stay.departure }
            : { unitId: l.unitId, ratePlanId: l.ratePlanId, adults: l.adults, children: l.children, customRate: l.customRate, arrival: l.arrival, departure: l.departure },
        ),
        ...(applyCurrent ? { applyCurrentPolicy: true } : {}),
      }
    : null;
  const preview = usePreviewChange(propertyId, bar.bookingId, input);
  const p = preview.data;
  const save = useBookingMutation(() => bookingsApi.modify(propertyId, bar.bookingId, { ...input!, ...(p?.requiresConfirmation ? { confirmTotal: p.after.grandTotal } : {}) }));
  const conflicts = p?.conflicts ?? [];
  const diff = p?.difference ?? 0;
  const needsConfirm = Boolean(p?.requiresConfirmation);
  const policyDiffers = p ? p.termsCurrent.policy !== p.termsBefore.policy || p.termsCurrent.freeUntilDays !== p.termsBefore.freeUntilDays || p.termsCurrent.penaltyNights !== p.termsBefore.penaltyNights : false;
  const from = (u: string, a: string, d: string) => t('place', { unit: unitNames[u] ?? '', arrival: formatDay(a, locale), departure: formatDay(d, locale) });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogTitle>{t(mode === 'move' ? 'titleMove' : 'titleResize')}</DialogTitle>
        <DialogDescription>{t('text', { number: bar.confirmationNo, guest: bar.guestName })}</DialogDescription>
        <div className="mt-6 space-y-5">
          <div className="flex flex-wrap items-center gap-3 rounded-card bg-surface-2 p-4 text-small">
            <span className="text-muted">{from(bar.unitId, bar.arrival, bar.departure)}</span>
            <ArrowRight className="size-4 shrink-0 text-faint rtl:rotate-180" aria-hidden />
            <span className="text-body-strong text-ink">{from(stay.unitId, stay.arrival, stay.departure)}</span>
          </div>
          {typeChanged ? <p className="text-caption text-muted">{t('otherType')}</p> : null}
          {preview.isPending || !ready ? <Skeleton className="h-28 w-full" /> : null}
          {preview.isError ? <p role="alert" className="text-small text-danger">{message(preview.error)}</p> : null}
          {p ? (
            <div className="space-y-4 rounded-card bg-surface-2 p-4">
              <dl className="space-y-2 text-small">
                <div className="flex justify-between gap-4"><dt className="text-muted">{tm('before')}</dt><dd><MoneyText fils={p.before.grandTotal} className="text-ink" /></dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted">{tm('after')}</dt><dd><MoneyText fils={p.after.grandTotal} className="text-ink" /></dd></div>
                <div className="flex justify-between gap-4 border-t border-default pt-2">
                  <dt className="text-body-strong text-ink">{diff === 0 ? t('samePrice') : diff > 0 ? tm('owesMore') : tm('owesLess')}</dt>
                  <dd><MoneyText fils={Math.abs(diff)} className={diff > 0 ? 'text-warning' : diff < 0 ? 'text-success' : 'text-ink'} /></dd>
                </div>
                <div className="flex justify-between gap-4"><dt className="text-muted">{tp('balanceAfter')}</dt><dd><MoneyText fils={p.balanceAfter} className="text-ink" /></dd></div>
              </dl>
              <p className="text-caption text-muted">{p.changedNights > 0 ? tm('changedNights', { nights: p.changedNights }) : tm('noRepricing')}</p>
              <div className="space-y-1 border-t border-default pt-3 text-small">
                <p className="text-caption text-muted">{tm('policyBefore')}</p>
                <p className="text-ink"><PolicyText terms={p.termsBefore} /></p>
                {applyCurrent && policyDiffers ? (
                  <>
                    <p className="pt-2 text-caption text-muted">{tm('policyAfter')}</p>
                    <p className="text-ink"><PolicyText terms={p.termsAfter} /></p>
                  </>
                ) : (
                  <p className="text-caption text-muted">{tm('policyKept')}</p>
                )}
              </div>
              {policyDiffers ? (
                <div className="space-y-2 rounded-card bg-surface p-3">
                  <p className="text-small text-ink"><PolicyText terms={p.termsCurrent} /></p>
                  <label className="flex items-center gap-3 text-small text-ink">
                    <Switch checked={applyCurrent} onCheckedChange={(v) => { setApplyCurrent(v); setConfirmed(false); }} aria-label={tm('applyCurrent')} />
                    {tm('applyCurrent')}
                  </label>
                </div>
              ) : null}
              {conflicts.length > 0 ? <p role="alert" className="text-small text-danger">{tm('conflict', { units: conflicts.map((c) => c.unitName).join(', ') })}</p> : null}
              {needsConfirm && conflicts.length === 0 ? (
                <label className="flex items-start gap-3 border-t border-default pt-3 text-small text-ink">
                  <Switch checked={confirmed} onCheckedChange={setConfirmed} aria-label={tm('confirmTotal', { total: formatAed(p.after.grandTotal) })} />
                  {tm('confirmTotal', { total: formatAed(p.after.grandTotal) })}
                </label>
              ) : null}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('keep')}</Button>
          <Button
            disabled={!p || conflicts.length > 0 || save.isPending || (needsConfirm && !confirmed)}
            loading={save.isPending}
            onClick={() =>
              save.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('saved'), tone: 'success' });
                  onClose();
                },
                onError: (e) => toast({ title: message(e), tone: 'danger' }),
              })
            }
          >
            {t('confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
