'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Plus, Trash2 } from 'lucide-react';
import { PAYMENT_METHODS, addDays, daysBetween, formatAed } from '@resort/shared';
import type { BookingRecord, CancellationTerms, PaymentMethod } from '@resort/shared';
import { DatePicker } from '@/components/kit/date-picker';
import { MoneyText } from '@/components/kit/money-text';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Badge } from '@/components/ui/badge';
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

interface LineRow {
  key: string;
  unitId: string;
  unitTypeName: string;
  unitName: string;
  ratePlanId: string | null;
  adults: number;
  children: number;
  customRate: number | null;
  arrival: string;
  departure: string;
  isNew: boolean;
}

/** The cancellation policy of a booking as one sentence. */
export function PolicyText({ terms }: { terms: CancellationTerms }) {
  const t = useTranslations('bookings.cancel');
  return <>{terms.policy === 'non_refundable' ? t('policyNonRefundable') : t('policyLine', { policy: t(`policies.${terms.policy}`), days: terms.freeUntilDays, nights: terms.penaltyNights })}</>;
}

/**
 * Change a booking: each unit has its own dates, units can be moved, added or removed. The new price, the difference
 * and the cancellation policy before and after are shown, and the new total has to be confirmed before it is saved.
 */
export function ModifyDialog({ booking, propertyId, open, onOpenChange }: DialogProps) {
  const t = useTranslations('bookings.modify');
  const tp = useTranslations('bookings.price');
  const message = useApiErrorMessage();
  const locale = useLocale();
  const today = todayString();
  const checkedIn = booking.status === 'checked_in';
  const original: LineRow[] = booking.units.map((l) => ({
    key: l.lineId,
    unitId: l.unitId,
    unitTypeName: l.unitTypeName,
    unitName: l.unitName,
    ratePlanId: l.ratePlanId,
    adults: l.adults,
    children: l.children,
    customRate: l.customRate,
    arrival: l.arrival,
    departure: l.departure,
    isNew: false,
  }));
  const [rows, setRows] = useState<LineRow[]>(original);
  const [adding, setAdding] = useState('');
  const [applyCurrent, setApplyCurrent] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const datesOk = rows.every((r) => r.arrival < r.departure);
  const first = rows.reduce((m, r) => (r.arrival < m ? r.arrival : m), rows[0]?.arrival ?? booking.arrival);
  const last = rows.reduce((m, r) => (r.departure > m ? r.departure : m), rows[0]?.departure ?? booking.departure);
  const availability = useAvailability(propertyId, { arrival: first, departure: last, adults: 1, children: 0, excludeBookingId: booking.id }, open && datesOk);

  const changed =
    applyCurrent ||
    rows.length !== original.length ||
    rows.some((r, i) => {
      const o = original[i];
      return !o || r.unitId !== o.unitId || r.arrival !== o.arrival || r.departure !== o.departure;
    });
  const unitsInput = rows.map((r) => ({ unitId: r.unitId, ratePlanId: r.ratePlanId, adults: r.adults, children: r.children, customRate: r.customRate, arrival: r.arrival, departure: r.departure }));
  const input = changed && datesOk ? { units: unitsInput, ...(applyCurrent ? { applyCurrentPolicy: true } : {}) } : null;
  const preview = usePreviewChange(propertyId, booking.id, input);
  const p = preview.data;
  const save = useBookingMutation(() => bookingsApi.modify(propertyId, booking.id, { ...input!, ...(p?.requiresConfirmation ? { confirmTotal: p.after.grandTotal } : {}) }));
  const conflicts = p?.conflicts ?? [];
  const problem = preview.isError ? message(preview.error) : null;
  const diff = p?.difference ?? 0;
  const policyDiffers = p ? p.termsCurrent.policy !== p.termsBefore.policy || p.termsCurrent.freeUntilDays !== p.termsBefore.freeUntilDays || p.termsCurrent.penaltyNights !== p.termsBefore.penaltyNights : false;
  const addable = (availability.data?.types ?? []).flatMap((type) => type.freeUnits.filter((u) => !rows.some((r) => r.unitId === u.id)).map((u) => ({ type, unit: u })));

  const patchRow = (key: string, patch: Partial<LineRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setConfirmed(false);
  };
  function addUnit() {
    const hit = addable.find((x) => x.unit.id === adding);
    if (!hit) return;
    const plan = hit.type.plans.find((pl) => pl.stayOk) ?? hit.type.plans[0];
    const arrival = first < today && checkedIn ? today : first;
    setRows((prev) => [
      ...prev,
      { key: `new-${hit.unit.id}`, unitId: hit.unit.id, unitTypeName: hit.type.name, unitName: hit.unit.name, ratePlanId: plan?.ratePlanId ?? null, adults: Math.min(2, hit.unit.maxAdults), children: 0, customRate: null, arrival, departure: last > arrival ? last : addDays(arrival, 1), isNew: true },
    ]);
    setAdding('');
    setConfirmed(false);
  }
  const needsConfirm = Boolean(p?.requiresConfirmation);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text', { number: booking.confirmationNo })}</DialogDescription>
        <div className="mt-6 space-y-6">
          <div className="space-y-4">
            {rows.map((r) => {
              const type = availability.data?.types.find((x) => x.freeUnits.some((u) => u.id === r.unitId) || x.name === r.unitTypeName);
              const options = (type?.freeUnits ?? []).filter((o) => o.id === r.unitId || !rows.some((x) => x.unitId === o.id));
              const lockedArrival = checkedIn && !r.isNew;
              return (
                <div key={r.key} className="space-y-3 rounded-card bg-surface-2 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-body-strong text-ink">
                      {r.unitName} <span className="text-small font-normal text-muted">{r.unitTypeName}</span>
                      {r.isNew ? <Badge className="ms-2" tone="accent">{t('newUnit')}</Badge> : null}
                    </p>
                    {rows.length > 1 ? (
                      <Button variant="ghost" size="sm" aria-label={t('remove', { unit: r.unitName })} onClick={() => { setRows((prev) => prev.filter((x) => x.key !== r.key)); setConfirmed(false); }}>
                        <Trash2 className="size-4" aria-hidden />
                        {t('removeShort')}
                      </Button>
                    ) : null}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label={t('arrival')} hint={lockedArrival ? t('arrivalLocked') : undefined}>
                      {(pp) => (
                        <DatePicker {...pp} value={r.arrival} disabled={lockedArrival} onChange={(v) => patchRow(r.key, { arrival: v, ...(r.departure <= v ? { departure: addDays(v, 1) } : {}) })} />
                      )}
                    </Field>
                    <Field label={t('departure')}>{(pp) => <DatePicker {...pp} value={r.departure} min={addDays(r.arrival, 1)} onChange={(v) => patchRow(r.key, { departure: v })} />}</Field>
                    {!r.isNew ? (
                      <Field label={t('unit', { type: r.unitTypeName })}>
                        {(pp) => (
                          <Select {...pp} value={r.unitId} onChange={(e) => { const o = options.find((x) => x.id === e.target.value); patchRow(r.key, { unitId: e.target.value, unitName: o?.name ?? r.unitName }); }}>
                            {!options.some((o) => o.id === r.unitId) ? <option value={r.unitId}>{r.unitName}</option> : null}
                            {options.map((o) => (
                              <option key={o.id} value={o.id}>{o.name}</option>
                            ))}
                          </Select>
                        )}
                      </Field>
                    ) : null}
                  </div>
                </div>
              );
            })}
            {addable.length > 0 ? (
              <div className="flex flex-wrap items-end gap-3">
                <Field label={t('addUnit')} className="min-w-48 flex-1">
                  {(pp) => (
                    <Select {...pp} value={adding} onChange={(e) => setAdding(e.target.value)}>
                      <option value="">{t('addUnitChoose')}</option>
                      {addable.map(({ type, unit }) => (
                        <option key={unit.id} value={unit.id}>{t('addUnitOption', { unit: unit.name, type: type.name })}</option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Button variant="secondary" disabled={!adding} onClick={addUnit}>
                  <Plus className="size-4" aria-hidden />
                  {t('addButton')}
                </Button>
              </div>
            ) : null}
          </div>

          {!input ? <p className="text-small text-muted">{t('nothingChanged')}</p> : null}
          {input && preview.isPending ? <Skeleton className="h-24 w-full" /> : null}
          {problem ? <p role="alert" className="text-small text-danger">{problem}</p> : null}
          {p ? (
            <div className="space-y-4 rounded-card bg-surface-2 p-4">
              <p className="text-small text-muted">
                {t('newStay', { arrival: formatDay(p.after.arrival, locale), departure: formatDay(p.after.departure, locale), nights: p.after.nights })}
              </p>
              <dl className="space-y-2 text-small">
                <div className="flex justify-between gap-4"><dt className="text-muted">{t('before')}</dt><dd><MoneyText fils={p.before.grandTotal} className="text-ink" /></dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted">{t('after')}</dt><dd><MoneyText fils={p.after.grandTotal} className="text-ink" /></dd></div>
                <div className="flex justify-between gap-4 border-t border-default pt-2">
                  <dt className="text-body-strong text-ink">{diff >= 0 ? t('owesMore') : t('owesLess')}</dt>
                  <dd><MoneyText fils={Math.abs(diff)} className={diff > 0 ? 'text-warning' : diff < 0 ? 'text-success' : 'text-ink'} /></dd>
                </div>
                <div className="flex justify-between gap-4"><dt className="text-muted">{tp('balanceAfter')}</dt><dd><MoneyText fils={p.balanceAfter} className="text-ink" /></dd></div>
              </dl>
              <p className="text-caption text-muted">{p.changedNights > 0 ? t('changedNights', { nights: p.changedNights }) : t('noRepricing')}</p>
              <div className="space-y-1 border-t border-default pt-3 text-small">
                <p className="text-caption text-muted">{t('policyBefore')}</p>
                <p className="text-ink"><PolicyText terms={p.termsBefore} /></p>
                {p.requiresConfirmation && (p.termsAfter.policy !== p.termsBefore.policy || p.termsAfter.freeUntilDays !== p.termsBefore.freeUntilDays || p.termsAfter.penaltyNights !== p.termsBefore.penaltyNights) ? (
                  <>
                    <p className="pt-2 text-caption text-muted">{t('policyAfter')}</p>
                    <p className="text-ink"><PolicyText terms={p.termsAfter} /></p>
                  </>
                ) : (
                  <p className="text-caption text-muted">{t('policyKept')}</p>
                )}
              </div>
              {policyDiffers ? (
                <div className="space-y-2 rounded-card bg-surface p-3">
                  <p className="text-small text-ink"><PolicyText terms={p.termsCurrent} /></p>
                  <label className="flex items-center gap-3 text-small text-ink">
                    <Switch checked={applyCurrent} onCheckedChange={(v) => { setApplyCurrent(v); setConfirmed(false); }} aria-label={t('applyCurrent')} />
                    {t('applyCurrent')}
                  </label>
                </div>
              ) : null}
              {conflicts.length > 0 ? (
                <p role="alert" className="text-small text-danger">
                  {t('conflict', { units: conflicts.map((c) => c.unitName).join(', ') })}
                </p>
              ) : null}
              {needsConfirm && conflicts.length === 0 ? (
                <label className="flex items-start gap-3 border-t border-default pt-3 text-small text-ink">
                  <Switch checked={confirmed} onCheckedChange={setConfirmed} aria-label={t('confirmTotal', { total: formatAed(p.after.grandTotal) })} />
                  {t('confirmTotal', { total: formatAed(p.after.grandTotal) })}
                </label>
              ) : null}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('close')}</Button>
          <Button
            disabled={!input || !p || conflicts.length > 0 || save.isPending || (needsConfirm && !confirmed)}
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
  const closed = booking.status === 'cancelled' || booking.status === 'no_show';
  const [kind, setKind] = useState<'deposit' | 'payment'>(booking.paid === 0 && !closed ? 'deposit' : 'payment');
  const [amount, setAmount] = useState(booking.balance > 0 ? (booking.balance / 100).toFixed(2) : '');
  const [method, setMethod] = useState<PaymentMethod>('card');
  const [reference, setReference] = useState('');
  const fils = useMemo(() => parseAed(amount), [amount]);
  const run = useBookingMutation(() => bookingsApi.pay(propertyId, booking.id, { kind, amount: fils ?? 0, method, reference }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{closed ? t('textFee', { balance: formatAed(booking.balance) }) : t('text', { balance: formatAed(booking.balance) })}</DialogDescription>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {closed ? null : (
            <Field label={t('kind')}>
              {(p) => (
                <Select {...p} value={kind} onChange={(e) => setKind(e.target.value as 'deposit' | 'payment')}>
                  <option value="deposit">{t('kinds.deposit')}</option>
                  <option value="payment">{t('kinds.payment')}</option>
                </Select>
              )}
            </Field>
          )}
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

// ---------------------------------------------------------------------------------------------------------------

/** Gives up the unpaid fee of a cancelled booking. Needs the refund permission and a reason; it is logged. */
export function WriteOffDialog({ booking, propertyId, open, onOpenChange }: DialogProps) {
  const t = useTranslations('bookings.writeOff');
  const message = useApiErrorMessage();
  const [reason, setReason] = useState('');
  const run = useBookingMutation(() => bookingsApi.writeOff(propertyId, booking.id, { reason }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text', { amount: formatAed(booking.balance), number: booking.confirmationNo })}</DialogDescription>
        <div className="mt-6">
          <Field label={t('reason')} invalid={reason.trim().length > 0 && reason.trim().length < 3}>{(p) => <Textarea {...p} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('close')}</Button>
          <Button
            variant="danger"
            disabled={reason.trim().length < 3 || run.isPending}
            loading={run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('done'), tone: 'success' });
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
