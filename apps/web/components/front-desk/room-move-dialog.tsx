'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { bookingsApi, useAvailability, useStayMutation } from '@/lib/api/hooks/bookings';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { roomChoices } from '@/lib/bookings/stay';
import { formatDay } from '@/lib/dates';
import { ChargeBox } from './charge-box';
import { RoomSelect, Section } from './stay-parts';
import type { StayDialogProps } from './stay-parts';

/** Moves a guest who is in house to another unit from tonight on. The agreed price stays; an upgrade can be charged on top. */
export function RoomMoveDialog({ booking, line, propertyId, onClose, unitId: preset = '' }: StayDialogProps & { unitId?: string }) {
  const t = useTranslations('frontDesk.move');
  const message = useApiErrorMessage();
  const locale = useLocale();
  const today = useToday();
  const [unitId, setUnitId] = useState(preset);
  const [reason, setReason] = useState('');
  const possible = today < line.departure;
  const availability = useAvailability(propertyId, { arrival: today, departure: line.departure, adults: 1, children: 0, excludeBookingId: booking.id }, possible);
  const groups = (availability.data?.types ?? [])
    .map((type) => ({ name: type.name, own: type.unitTypeId === line.unitTypeId, units: roomChoices(type, booking, line).filter((u) => u.id !== line.unitId) }))
    .filter((x) => x.units.length > 0)
    .sort((a, b) => Number(b.own) - Number(a.own));
  const chosen = groups.some((x) => x.units.some((u) => u.id === unitId));
  const run = useStayMutation(() => bookingsApi.moveRoom(propertyId, booking.id, line.lineId, { unitId, reason }));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogTitle>{t('title', { guest: booking.guest.name })}</DialogTitle>
        <DialogDescription>{possible ? t('text', { unit: line.unitName, today: formatDay(today, locale), departure: formatDay(line.departure, locale) }) : t('leavesToday')}</DialogDescription>
        {possible ? (
          <div className="mt-6 space-y-5">
            {!availability.isPending && groups.length === 0 ? (
              <p role="status" className="text-small text-warning">{t('noUnits')}</p>
            ) : (
              <RoomSelect label={t('unit')} placeholder={t('choose')} groups={groups} value={chosen ? unitId : ''} onChange={setUnitId} />
            )}
            {preset && unitId === preset && !availability.isPending && !chosen ? <p role="alert" className="text-small text-danger">{t('notSuitable')}</p> : null}
            <Field label={t('reason')}>{(p) => <Textarea {...p} rows={2} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />}</Field>
            <Section title={t('price')}>
              <p className="text-small text-muted">{t('priceKept')}</p>
              <ChargeBox booking={booking} propertyId={propertyId} />
            </Section>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
          {possible ? (
            <Button
              disabled={!chosen || run.isPending}
              loading={run.isPending}
              onClick={() =>
                run.mutate(undefined, {
                  onSuccess: () => {
                    toast({ title: t('done', { guest: booking.guest.name }), tone: 'success' });
                    onClose();
                  },
                  onError: (e) => toast({ title: message(e), tone: 'danger' }),
                })
              }
            >
              {t('confirm')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
