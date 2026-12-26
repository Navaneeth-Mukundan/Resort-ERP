'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ShieldAlert, UserPlus, X } from 'lucide-react';
import type { GuestRecord } from '@resort/shared';
import { GuestPicker } from '@/components/bookings/guest-picker';
import { useCountries } from '@/components/guests/country';
import { GuestIdSection } from '@/components/guests/guest-id-section';
import { idExpiryState } from '@/components/guests/id-status';
import { Avatar } from '@/components/kit/avatar';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { bookingsApi, useAvailability, useStayMutation } from '@/lib/api/hooks/bookings';
import { useGuest } from '@/lib/api/hooks/guests';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useProperty } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { roomChoices, suggestedFee } from '@/lib/bookings/stay';
import { formatDay } from '@/lib/dates';
import { ChargeBox } from './charge-box';
import { BalanceBox, RoomSelect, Section } from './stay-parts';
import type { StayDialogProps } from './stay-parts';

/** Checks one unit of a booking in: the guest and their ID, who else is staying, the unit, money and the key. */
export function CheckInDialog({ booking, line, propertyId, onClose }: StayDialogProps) {
  const t = useTranslations('frontDesk.checkIn');
  const message = useApiErrorMessage();
  const locale = useLocale();
  const countries = useCountries();
  const { can } = useSession();
  const today = useToday();
  const guest = useGuest(can('guests.view') ? booking.guest.id : '');
  const property = useProperty(propertyId);
  const [showId, setShowId] = useState(false);
  const [adding, setAdding] = useState(false);
  const [others, setOthers] = useState<GuestRecord[]>([]);
  const [acknowledged, setAcknowledged] = useState(false);
  const [unitId, setUnitId] = useState(line.unitId);
  const [keyNumber, setKeyNumber] = useState('');

  const from = line.arrival > today ? line.arrival : today;
  const availability = useAvailability(propertyId, { arrival: from, departure: line.departure, adults: 1, children: 0, excludeBookingId: booking.id }, from < line.departure);
  const type = availability.data?.types.find((x) => x.unitTypeId === line.unitTypeId);
  const choices = type ? roomChoices(type, booking, line) : [];
  // The booked unit stays in the list even when it cannot be given now, so staff see why they have to pick another.
  const units = choices.some((u) => u.id === line.unitId) || availability.isPending ? choices : [{ id: line.unitId, name: line.unitName, status: 'occupied' as const }, ...choices];

  const room = line.adults + line.children - 1;
  const blacklisted = others.filter((g) => g.blacklisted);
  const run = useStayMutation(() =>
    bookingsApi.checkIn(propertyId, booking.id, line.lineId, {
      ...(unitId !== line.unitId ? { unitId } : {}),
      keyNumber,
      guestIds: others.map((g) => g.id),
      acknowledgeBlacklist: acknowledged,
    }),
  );
  const g = guest.data;
  const idState = g ? idExpiryState(g.idExpiry) : 'none';
  const idMissing = g ? !g.idType && g.documents.length === 0 : false;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{t('title', { unit: line.unitName })}</DialogTitle>
        <DialogDescription>{t('text', { number: booking.confirmationNo, arrival: formatDay(line.arrival, locale), departure: formatDay(line.departure, locale) })}</DialogDescription>
        <div className="mt-6 space-y-5">
          {booking.guest.blacklisted ? (
            <p role="alert" className="flex items-center gap-2 rounded-card bg-danger-soft p-4 text-small text-danger">
              <ShieldAlert className="size-4 shrink-0" aria-hidden />
              {t('blacklisted', { guest: booking.guest.name })}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-4">
            <Avatar name={booking.guest.name} />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-body-strong text-ink">
                {booking.guest.name}
                {idState === 'expired' ? <Badge tone="danger">{t('idExpired')}</Badge> : idMissing ? <Badge tone="warning">{t('idMissing')}</Badge> : g ? <Badge tone="success">{t('idOnFile')}</Badge> : null}
              </p>
              <p className="flex flex-wrap gap-x-3 text-small text-muted">
                {booking.guest.nationality ? <span>{countries.name(booking.guest.nationality)}</span> : null}
                {booking.guest.phone ? <span dir="ltr">{booking.guest.phone}</span> : null}
              </p>
            </div>
            {g ? <Button variant="secondary" size="sm" aria-expanded={showId} onClick={() => setShowId(!showId)}>{showId ? t('hideId') : t('showId')}</Button> : null}
          </div>
          {g && showId ? <GuestIdSection guest={g} /> : null}

          {room > 0 ? (
            <Section title={t('others')}>
              <p className="text-small text-muted">{t('othersText', { count: room })}</p>
              {others.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {others.map((o) => {
                    const name = `${o.firstName} ${o.lastName}`;
                    return (
                      <li key={o.id} className="flex items-center gap-2 rounded-full bg-surface-2 py-1 ps-1 pe-2 text-small text-ink">
                        <Avatar name={name} size="sm" />
                        {name}
                        <button type="button" aria-label={t('removeOther', { name })} className="rounded-full p-1 text-faint hover:text-ink" onClick={() => setOthers(others.filter((x) => x.id !== o.id))}>
                          <X className="size-4" aria-hidden />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {blacklisted.length > 0 ? (
                <div role="alert" className="space-y-3 rounded-card bg-danger-soft p-4 text-small">
                  <p className="text-danger">{t('blacklisted', { guest: blacklisted.map((x) => `${x.firstName} ${x.lastName}`).join(', ') })}</p>
                  <label className="flex items-center gap-3 text-ink">
                    <Switch checked={acknowledged} onCheckedChange={setAcknowledged} aria-label={t('blacklistConfirm')} />
                    {t('blacklistConfirm')}
                  </label>
                </div>
              ) : null}
              {adding ? (
                <GuestPicker
                  guest={null}
                  acknowledged={false}
                  onAcknowledge={() => undefined}
                  canCreate={can('guests.manage')}
                  onChange={(picked) => {
                    if (picked && picked.id !== booking.guest.id && !others.some((x) => x.id === picked.id)) {
                      setOthers([...others, picked]);
                      if (picked.blacklisted) setAcknowledged(false);
                    }
                    setAdding(false);
                  }}
                />
              ) : others.length < room && can('guests.view') ? (
                <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
                  <UserPlus className="size-4" aria-hidden />
                  {t('addOther')}
                </Button>
              ) : null}
            </Section>
          ) : null}

          <Section title={t('unitAndKey')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <RoomSelect label={t('unit', { type: line.unitTypeName })} groups={[{ name: line.unitTypeName, units }]} value={unitId} onChange={setUnitId} />
              <Field label={t('key')}>{(p) => <Input {...p} value={keyNumber} maxLength={40} onChange={(e) => setKeyNumber(e.target.value)} />}</Field>
            </div>
          </Section>

          <Section title={t('money')}>
            <BalanceBox booking={booking} propertyId={propertyId} />
            {property.data ? (
              <ChargeBox booking={booking} propertyId={propertyId} suggestion={{ name: t('earlyFee'), amount: suggestedFee(booking, line.unitId, property.data.earlyCheckInFee, 'first'), hint: t('from', { time: property.data.checkInTime }) }} />
            ) : null}
          </Section>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
          <Button
            disabled={run.isPending || (blacklisted.length > 0 && !acknowledged)}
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
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
