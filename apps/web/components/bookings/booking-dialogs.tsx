'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { PAYMENT_METHODS, addDays, daysBetween, formatAed } from '@resort/shared';
import type { BookingRecord, PaymentMethod } from '@resort/shared';
import { DatePicker } from '@/components/kit/date-picker';
import { MoneyText } from '@/components/kit/money-text';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { bookingsApi, useAvailability, useBookingMutation, useCancellationPreview, usePreviewChange } from '@/lib/api/hooks/bookings';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { formatDay, todayString } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { parseAed } from './aed';

interface DialogProps {
  booking: BookingRecord;
  propertyId: string;
  slug: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

// ---------------------------------------------------------------------------------------------------------------

/** Change dates or move to another unit. The new price and the difference are shown before anything is saved. */
export function ModifyDialog({ booking, propertyId, open, onOpenChange }: DialogProps) {
  const t = useTranslations('bookings.modify');
  const tp = useTranslations('bookings.price');
  const message = useApiErrorMessage();
  const locale = useLocale();
  const [arrival, setArrival] = useState(booking.arrival);
  const [departure, setDeparture] = useState(booking.departure);
  const [unitByLine, setUnitByLine] = useState<Record<string, string>>({});
  const checkedIn = booking.status === 'checked_in';
  const datesOk = arrival < departure;
  const adults = booking.units.reduce((s, u) => s + u.adults, 0);
  const children = booking.units.reduce((s, u) => s + u.children, 0);
  const availability = useAvailability(propertyId, { arrival, departure, adults: 1, children: 0, excludeBookingId: booking.id }, open && datesOk);

  const units = booking.units.map((l) => ({
    unitId: unitByLine[l.lineId] ?? l.unitId,
    ratePlanId: l.ratePlanId,
    adults: l.adults,
    children: l.children,
    customRate: l.customRate,
  }));
  const changed = arrival !== booking.arrival || departure !== booking.departure || units.some((u, i) => u.unitId !== booking.units[i]!.unitId);
  const input = changed && datesOk ? { arrival, departure, units } : null;
  const preview = usePreviewChange(propertyId, booking.id, input);
  const save = useBookingMutation(() => bookingsApi.modify(propertyId, booking.id, input!));
  const conflicts = preview.data?.conflicts ?? [];
  const problem = preview.isError ? message(preview.error) : null;
  void adults;
  void children;

  const unitNames = Object.fromEntries(booking.units.map((l) => [l.unitId, l.unitName]));
  const diff = preview.data?.difference ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text', { number: booking.confirmationNo })}</DialogDescription>
        <div className="mt-6 space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('arrival')} hint={checkedIn ? t('arrivalLocked') : undefined}>
              {(p) => <DatePicker {...p} value={arrival} disabled={checkedIn} onChange={(v) => { setArrival(v); if (v && departure <= v) setDeparture(addDays(v, 1)); }} />}
            </Field>
            <Field label={t('departure')}>{(p) => <DatePicker {...p} value={departure} min={addDays(arrival, 1)} onChange={setDeparture} />}</Field>
          </div>
          {!checkedIn ? (
            <div className="space-y-3">
              {booking.units.map((l) => {
                const type = availability.data?.types.find((x) => x.unitTypeId === l.unitTypeId);
                const options = type ? type.freeUnits : [];
                const current = unitByLine[l.lineId] ?? l.unitId;
                const includesCurrent = options.some((o) => o.id === current);
                return (
                  <Field key={l.lineId} label={t('unit', { type: l.unitTypeName })}>
                    {(p) => (
                      <Select {...p} value={current} onChange={(e) => setUnitByLine((prev) => ({ ...prev, [l.lineId]: e.target.value }))}>
                        {!includesCurrent ? <option value={current}>{unitNames[current] ?? l.unitName}</option> : null}
                        {options.map((o) => (
                          <option key={o.id} value={o.id}>{o.name}</option>
                        ))}
                      </Select>
                    )}
                  </Field>
                );
              })}
            </div>
          ) : null}

          {!input ? <p className="text-small text-muted">{t('nothingChanged')}</p> : null}
          {input && preview.isPending ? <Skeleton className="h-24 w-full" /> : null}
          {problem ? <p role="alert" className="text-small text-danger">{problem}</p> : null}
          {preview.data ? (
            <div className="space-y-3 rounded-card bg-surface-2 p-4">
              <p className="text-small text-muted">
                {t('newStay', { arrival: formatDay(preview.data.after.arrival, locale), departure: formatDay(preview.data.after.departure, locale), nights: preview.data.after.nights })}
              </p>
              <dl className="space-y-2 text-small">
                <div className="flex justify-between gap-4"><dt className="text-muted">{t('before')}</dt><dd><MoneyText fils={preview.data.before.grandTotal} className="text-ink" /></dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted">{t('after')}</dt><dd><MoneyText fils={preview.data.after.grandTotal} className="text-ink" /></dd></div>
                <div className="flex justify-between gap-4 border-t border-default pt-2">
                  <dt className="text-body-strong text-ink">{diff >= 0 ? t('owesMore') : t('owesLess')}</dt>
                  <dd><MoneyText fils={Math.abs(diff)} className={diff > 0 ? 'text-warning' : diff < 0 ? 'text-success' : 'text-ink'} /></dd>
                </div>
                <div className="flex justify-between gap-4"><dt className="text-muted">{tp('balanceAfter')}</dt><dd><MoneyText fils={preview.data.balanceAfter} className="text-ink" /></dd></div>
              </dl>
              {conflicts.length > 0 ? (
                <p role="alert" className="text-small text-danger">
                  {t('conflict', { units: conflicts.map((c) => c.unitName).join(', ') })}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('close')}</Button>
          <Button
            disabled={!input || !preview.data || conflicts.length > 0 || save.isPending}
            loading={save.isPending}
            onClick={() =>
              save.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('saved'), tone: 'success' });
                  onOpenChange(false);
                },
                onError: (e) => toast({ title: message(e), tone: 'danger' }),
              })
            }
          >
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------------------------

/** Cancel, or mark a no-show. Shows what the booking's cancellation policy charges today before the user confirms. */
export function CancelDialog({ booking, propertyId, open, onOpenChange, noShow }: DialogProps & { noShow: boolean }) {
  const t = useTranslations(noShow ? 'bookings.noShow' : 'bookings.cancel');
  const tc = useTranslations('bookings.cancel');
  const message = useApiErrorMessage();
  const [reason, setReason] = useState('');
  const [waive, setWaive] = useState(false);
  const [settlement, setSettlement] = useState<'refund' | 'credit'>('refund');
  const preview = useCancellationPreview(propertyId, booking.id, noShow, open);
  const p = preview.data;
  const charge = waive ? 0 : (p?.charge ?? 0);
  const refundDue = Math.max(0, booking.paid - charge);
  const stillOwed = Math.max(0, charge - booking.paid);
  const run = useBookingMutation(() =>
    noShow ? bookingsApi.noShow(propertyId, booking.id, { reason, waivePenalty: waive }) : bookingsApi.cancel(propertyId, booking.id, { reason, waivePenalty: waive, settlement }),
  );
  const reasonOk = noShow || reason.trim().length >= 3;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text', { number: booking.confirmationNo, guest: booking.guest.name })}</DialogDescription>
        <div className="mt-6 space-y-5">
          {preview.isPending ? <Skeleton className="h-28 w-full" /> : null}
          {p ? (
            <div className="space-y-3 rounded-card bg-surface-2 p-4">
              <p className="text-small text-muted">
                {p.terms.policy === 'non_refundable'
                  ? tc('policyNonRefundable')
                  : tc('policyLine', { policy: tc(`policies.${p.terms.policy}`), days: p.terms.freeUntilDays, nights: p.terms.penaltyNights })}
              </p>
              <p className="text-small text-ink">
                {p.free && !noShow ? tc('free') : tc('chargeNow', { nights: p.chargedNights, amount: formatAed(p.charge) })}
              </p>
              <dl className="space-y-2 text-small">
                <div className="flex justify-between gap-4"><dt className="text-muted">{tc('penalty')}</dt><dd><MoneyText fils={charge} className="text-ink" /></dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted">{tc('received')}</dt><dd><MoneyText fils={booking.paid} className="text-ink" /></dd></div>
                {refundDue > 0 ? (
                  <div className="flex justify-between gap-4 border-t border-default pt-2"><dt className="text-body-strong text-ink">{tc('refundDue')}</dt><dd><MoneyText fils={refundDue} className="text-success" /></dd></div>
                ) : null}
                {stillOwed > 0 ? (
                  <div className="flex justify-between gap-4 border-t border-default pt-2"><dt className="text-body-strong text-ink">{tc('stillOwed')}</dt><dd><MoneyText fils={stillOwed} className="text-warning" /></dd></div>
                ) : null}
              </dl>
            </div>
          ) : null}
          <Field label={t('reason')} invalid={!reasonOk && reason.length > 0}>
            {(f) => <Textarea {...f} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />}
          </Field>
          {!noShow && refundDue > 0 ? (
            <Field label={tc('settlement')}>
              {(f) => (
                <Select {...f} value={settlement} onChange={(e) => setSettlement(e.target.value as 'refund' | 'credit')}>
                  <option value="refund">{tc('settlementRefund')}</option>
                  <option value="credit">{tc('settlementCredit')}</option>
                </Select>
              )}
            </Field>
          ) : null}
          {p && p.charge > 0 ? (
            <label className="flex items-center gap-3 text-small text-ink">
              <Switch checked={waive} onCheckedChange={setWaive} aria-label={tc('waive')} />
              {tc('waive')}
            </label>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('keep')}</Button>
          <Button
            variant="danger"
            disabled={!reasonOk || !p || run.isPending}
            loading={run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('done', { number: booking.confirmationNo }), tone: 'success' });
                  onOpenChange(false);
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

// ---------------------------------------------------------------------------------------------------------------

export function DuplicateDialog({ booking, propertyId, slug, open, onOpenChange }: DialogProps) {
  const t = useTranslations('bookings.duplicate');
  const router = useRouter();
  const message = useApiErrorMessage();
  const today = todayString();
  const [arrival, setArrival] = useState(booking.arrival >= today ? addDays(booking.departure, 7) : addDays(today, 7));
  const [departure, setDeparture] = useState(addDays(arrival, booking.nights));
  const [autoAssign, setAutoAssign] = useState(true);
  const run = useBookingMutation(() => bookingsApi.duplicate(propertyId, booking.id, { arrival, departure, autoAssign }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text', { number: booking.confirmationNo, guest: booking.guest.name })}</DialogDescription>
        <div className="mt-6 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('arrival')}>
              {(p) => <DatePicker {...p} value={arrival} min={today} onChange={(v) => { setArrival(v); if (v) setDeparture(addDays(v, Math.max(1, daysBetween(arrival, departure)))); }} />}
            </Field>
            <Field label={t('departure')}>{(p) => <DatePicker {...p} value={departure} min={addDays(arrival, 1)} onChange={setDeparture} />}</Field>
          </div>
          <label className="flex items-center gap-3 text-small text-ink">
            <Switch checked={autoAssign} onCheckedChange={setAutoAssign} aria-label={t('autoAssign')} />
            {t('autoAssign')}
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('close')}</Button>
          <Button
            loading={run.isPending}
            disabled={arrival >= departure || run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: (b) => {
                  toast({ title: t('done', { number: b.confirmationNo }), tone: 'success' });
                  onOpenChange(false);
                  router.push(propertyPath(slug, `bookings/${b.id}`));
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

// ---------------------------------------------------------------------------------------------------------------

export function PaymentDialog({ booking, propertyId, open, onOpenChange }: DialogProps) {
  const t = useTranslations('bookings.payment');
  const message = useApiErrorMessage();
  const [kind, setKind] = useState<'deposit' | 'payment'>(booking.paid === 0 ? 'deposit' : 'payment');
  const [amount, setAmount] = useState(booking.balance > 0 ? (booking.balance / 100).toFixed(2) : '');
  const [method, setMethod] = useState<PaymentMethod>('card');
  const [reference, setReference] = useState('');
  const fils = useMemo(() => parseAed(amount), [amount]);
  const run = useBookingMutation(() => bookingsApi.pay(propertyId, booking.id, { kind, amount: fils ?? 0, method, reference }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text', { balance: formatAed(booking.balance) })}</DialogDescription>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <Field label={t('kind')}>
            {(p) => (
              <Select {...p} value={kind} onChange={(e) => setKind(e.target.value as 'deposit' | 'payment')}>
                <option value="deposit">{t('kinds.deposit')}</option>
                <option value="payment">{t('kinds.payment')}</option>
              </Select>
            )}
          </Field>
          <Field label={t('amount')} invalid={!fils}>{(p) => <Input {...p} dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
          <Field label={t('method')}>
            {(p) => (
              <Select {...p} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>{t(`methods.${m}`)}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('reference')}>{(p) => <Input {...p} value={reference} onChange={(e) => setReference(e.target.value)} />}</Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('close')}</Button>
          <Button
            disabled={!fils || run.isPending}
            loading={run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('done', { amount: formatAed(fils ?? 0) }), tone: 'success' });
                  onOpenChange(false);
                },
                onError: (e) => toast({ title: message(e), tone: 'danger' }),
              })
            }
          >
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
