'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatAed } from '@resort/shared';
import { RefundDialog } from '@/components/billing/refund-dialog';
import { PriceBreakdown } from '@/components/bookings/price-breakdown';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { bookingsApi, useBookingMutation, usePreviewChange, useStayMutation } from '@/lib/api/hooks/bookings';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useProperty } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { isLastInHouse, linesWith, suggestedFee } from '@/lib/bookings/stay';
import { formatDay } from '@/lib/dates';
import { ChargeBox } from './charge-box';
import { BalanceBox, Section } from './stay-parts';
import type { StayDialogProps } from './stay-parts';

/** Checks one unit out: the bill, late charges, payment, an early departure, and a reason when money stays open. */
export function CheckOutDialog({ booking, line, propertyId, onClose }: StayDialogProps) {
  const t = useTranslations('frontDesk.checkOut');
  const message = useApiErrorMessage();
  const locale = useLocale();
  const { can } = useSession();
  const today = useToday();
  const property = useProperty(propertyId);
  const [reason, setReason] = useState('');
  /** After the last unit leaves with money to give back: pay it out right away. */
  const [refund, setRefund] = useState<{ balance: number; paid: number } | null>(null);

  const leavesEarly = line.departure > today;
  // A guest who arrived today has no night left to pay for if the stay were shortened.
  const canShorten = leavesEarly && line.arrival < today && !booking.invoice;
  const input = canShorten ? { units: linesWith(booking, line.lineId, { departure: today }) } : null;
  const preview = usePreviewChange(propertyId, booking.id, input);
  const p = preview.isPlaceholderData ? undefined : preview.data;
  const shorten = useBookingMutation(() => bookingsApi.modify(propertyId, booking.id, { ...input!, ...(p?.requiresConfirmation ? { confirmTotal: p.after.grandTotal } : {}) }));
  const last = isLastInHouse(booking, line.lineId);
  const owes = last && booking.balance > 0;
  const mayLeaveOpen = can('bookings.checkOutUnpaid');
  const run = useStayMutation(() => bookingsApi.checkOut(propertyId, booking.id, line.lineId, { keepPrice: leavesEarly, balanceReason: owes ? reason : '' }));

  if (refund) return <RefundDialog propertyId={propertyId} folioId={booking.id} balance={refund.balance} paid={refund.paid} onClose={onClose} />;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{t('title', { unit: line.unitName })}</DialogTitle>
        <DialogDescription>{t('text', { guest: booking.guest.name, number: booking.confirmationNo, departure: formatDay(line.departure, locale) })}</DialogDescription>
        <div className="mt-6 space-y-5">
          <PriceBreakdown breakdown={booking.pricing} unitNames={Object.fromEntries(booking.units.map((u) => [u.unitId, u.unitName]))} />
          <BalanceBox booking={booking} propertyId={propertyId} />
          {!last ? <p className="text-small text-muted">{t('othersInHouse')}</p> : null}

          {leavesEarly ? (
            <Section title={t('early')}>
              <p className="text-small text-muted">{canShorten || booking.invoice ? t('earlyText', { departure: formatDay(line.departure, locale), total: formatAed(booking.total) }) : t('earlySameDay')}</p>
              {canShorten && preview.isError ? <p role="alert" className="text-small text-danger">{message(preview.error)}</p> : null}
              {canShorten && p ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-small text-ink">{p.balanceAfter < 0 ? t('shortenedRefund', { total: formatAed(p.after.grandTotal), refund: formatAed(-p.balanceAfter) }) : t('shortenedTotal', { total: formatAed(p.after.grandTotal), balance: formatAed(p.balanceAfter) })}</p>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={shorten.isPending || p.conflicts.length > 0}
                    loading={shorten.isPending}
                    onClick={() => shorten.mutate(undefined, { onSuccess: () => toast({ title: t('shortened'), tone: 'success' }), onError: (e) => toast({ title: message(e), tone: 'danger' }) })}
                  >
                    {t('shorten')}
                  </Button>
                </div>
              ) : null}
            </Section>
          ) : null}

          <Section title={t('charges')}>
            {property.data ? (
              <ChargeBox booking={booking} propertyId={propertyId} suggestion={{ name: t('lateFee'), amount: suggestedFee(booking, line.unitId, property.data.lateCheckOutFee, 'last'), hint: t('until', { time: property.data.checkOutTime }) }} />
            ) : null}
          </Section>

          {owes ? (
            <Section title={t('open', { balance: formatAed(booking.balance) })}>
              {mayLeaveOpen ? (
                <Field label={t('reason')} hint={t('reasonHint')}>{(f) => <Textarea {...f} rows={2} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />}</Field>
              ) : (
                <p role="status" className="text-small text-warning">{t('mustPay')}</p>
              )}
            </Section>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
          <Button
            disabled={run.isPending || shorten.isPending || (owes && (!mayLeaveOpen || reason.trim().length < 3))}
            loading={run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: (b) => {
                  const over = b.status === 'checked_out';
                  toast({ title: t('done', { guest: booking.guest.name, unit: line.unitName }), tone: 'success', ...(over && b.invoice ? { description: t('invoiced', { number: b.invoice.number }) } : {}) });
                  if (over && !b.invoice && b.total > 0 && property.data?.invoiceSettings.autoIssue) toast({ title: t('notInvoiced'), tone: 'warning' });
                  if (over && b.balance < 0 && can('payments.refund')) setRefund({ balance: b.balance, paid: b.paid });
                  else onClose();
                },
                onError: (e) => toast({ title: message(e), tone: 'danger' }),
              })
            }
          >
            {owes && mayLeaveOpen ? t('confirmOpen') : t('confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
