'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { PAYMENT_METHODS, formatAed, needsReference } from '@resort/shared';
import type { PaymentMethod } from '@resort/shared';
import { parseAed } from '@/components/bookings/aed';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { billingApi } from '@/lib/api/hooks/billing';
import { useBookingMutation } from '@/lib/api/hooks/bookings';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';

/** Pays money back to the guest: what they have in credit, or, confirmed on purpose, more than that. */
export function RefundDialog({ propertyId, folioId, balance, paid, onClose }: { propertyId: string; folioId: string; balance: number; paid: number; onClose: () => void }) {
  const t = useTranslations('billing.refund');
  const tm = useTranslations('billing.methods');
  const message = useApiErrorMessage();
  const credit = Math.min(Math.max(0, -balance), paid);
  const [amount, setAmount] = useState(credit > 0 ? (credit / 100).toFixed(2) : '');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [allowOwing, setAllowOwing] = useState(false);
  const fils = parseAed(amount);
  const overPaid = (fils ?? 0) > paid;
  const owes = !overPaid && (fils ?? 0) > credit;
  const run = useBookingMutation(() => billingApi.refund(propertyId, folioId, { amount: fils!, method, reference, reason, allowOwing: owes }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{credit > 0 ? t('text', { credit: formatAed(credit) }) : t('textNone', { paid: formatAed(paid) })}</DialogDescription>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <Field label={t('amount')} invalid={fils === null}>{(p) => <Input {...p} dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
          <Field label={t('method')}>
            {(p) => (
              <Select {...p} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{tm(m)}</option>)}
              </Select>
            )}
          </Field>
          <Field label={t('reference')} hint={needsReference(method) ? t('referenceNeeded') : undefined} className="sm:col-span-2">{(p) => <Input {...p} value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />}</Field>
          <Field label={t('reason')} hint={t('reasonHint')} className="sm:col-span-2">{(p) => <Textarea {...p} rows={2} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />}</Field>
          {overPaid ? <p role="alert" className="text-small text-danger sm:col-span-2">{t('overPaid', { paid: formatAed(paid) })}</p> : null}
          {owes ? (
            <label className="flex items-center gap-3 rounded-panel bg-warning-soft p-4 text-small text-ink sm:col-span-2">
              <Switch checked={allowOwing} onCheckedChange={setAllowOwing} aria-label={t('owes', { amount: formatAed(balance + fils!) })} />
              {t('owes', { amount: formatAed(balance + fils!) })}
            </label>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
          <Button
            disabled={!fils || overPaid || (owes && !allowOwing) || reason.trim().length < 3 || (needsReference(method) && !reference.trim()) || run.isPending}
            loading={run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('done', { amount: formatAed(fils!) }), tone: 'success' });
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
