'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus, X } from 'lucide-react';
import { formatAed, needsReference } from '@resort/shared';
import type { PaymentMethod } from '@resort/shared';
import { parseAed } from '@/components/bookings/aed';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { useOffered } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { billingApi } from '@/lib/api/hooks/billing';
import { useBookingMutation } from '@/lib/api/hooks/bookings';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';

interface Part {
  amount: string;
  method: PaymentMethod;
  reference: string;
}
const MAX_PARTS = 6;
const toBox = (fils: number): string => (fils > 0 ? (fils / 100).toFixed(2) : '');

export interface PaymentDialogProps {
  propertyId: string;
  /** A booking or a folio without one. */
  folioId: string;
  balance: number;
  /** The most that can be taken. Null: a guest still to stay can pay ahead. */
  maxPayment: number | null;
  /** Start as a deposit: nothing has been paid yet. */
  deposit?: boolean;
  onClose: () => void;
}

/** Takes a payment, or one split over several methods. All parts are saved together. */
export function PaymentDialog({ propertyId, folioId, balance, maxPayment, deposit = false, onClose }: PaymentDialogProps) {
  const t = useTranslations('billing.payment');
  const tm = useTranslations('billing.methods');
  const message = useApiErrorMessage();
  const [kind, setKind] = useState<'deposit' | 'payment'>(deposit ? 'deposit' : 'payment');
  const methods = useOffered().paymentMethods;
  const [chosen, setParts] = useState<Part[]>([{ amount: toBox(balance), method: 'card', reference: '' }]);
  const parts = chosen.map((p) => (methods.includes(p.method) ? p : { ...p, method: methods[0]! }));
  const amounts = parts.map((p) => parseAed(p.amount));
  const total = amounts.reduce<number>((s, a) => s + (a ?? 0), 0);
  const over = maxPayment !== null && total > maxPayment;
  const missingReference = parts.some((p) => needsReference(p.method) && !p.reference.trim());
  const change = (i: number, over2: Partial<Part>) => setParts(parts.map((p, n) => (n === i ? { ...p, ...over2 } : p)));
  const run = useBookingMutation(() => billingApi.pay(propertyId, folioId, { kind, parts: parts.map((p, i) => ({ amount: amounts[i]!, method: p.method, reference: p.reference })) }));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{balance < 0 ? t('textCredit', { credit: formatAed(-balance) }) : t('text', { balance: formatAed(balance) })}</DialogDescription>
        <div className="mt-6 space-y-5">
          {maxPayment === null ? (
            <Field label={t('kind')}>
              {(p) => (
                <Select {...p} value={kind} onChange={(e) => setKind(e.target.value as 'deposit' | 'payment')}>
                  <option value="deposit">{t('kinds.deposit')}</option>
                  <option value="payment">{t('kinds.payment')}</option>
                </Select>
              )}
            </Field>
          ) : null}
          <ul className="space-y-4">
            {parts.map((part, i) => (
              <li key={i} className="flex items-start gap-3 border-t border-default pt-4">
                <div className="grid flex-1 gap-4 sm:grid-cols-3">
                  <Field label={t('amount')} invalid={amounts[i] === null}>{(p) => <Input {...p} dir="ltr" inputMode="decimal" value={part.amount} onChange={(e) => change(i, { amount: e.target.value })} />}</Field>
                  <Field label={t('method')}>
                    {(p) => (
                      <Select {...p} value={part.method} onChange={(e) => change(i, { method: e.target.value as PaymentMethod })}>
                        {methods.map((m) => <option key={m} value={m}>{tm(m)}</option>)}
                      </Select>
                    )}
                  </Field>
                  <Field label={part.method === 'city_ledger' ? t('company') : t('reference')} hint={t(`hints.${part.method}`)}>
                    {(p) => <Input {...p} value={part.reference} maxLength={80} onChange={(e) => change(i, { reference: e.target.value })} />}
                  </Field>
                </div>
                {parts.length > 1 ? (
                  <Button variant="ghost" size="icon" className="mt-6" aria-label={t('removePart', { number: i + 1 })} onClick={() => setParts(parts.filter((_, n) => n !== i))}>
                    <X className="size-4" aria-hidden />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button variant="secondary" size="sm" disabled={parts.length >= MAX_PARTS} onClick={() => setParts([...parts, { amount: toBox(balance - total), method: 'cash', reference: '' }])}>
              <Plus className="size-4" aria-hidden />
              {t('split')}
            </Button>
            <p aria-live="polite" className={over ? 'text-small text-danger' : 'text-small text-ink'}>
              {over ? t('over', { max: formatAed(maxPayment) }) : t('after', { total: formatAed(total), balance: formatAed(balance - total) })}
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
          <Button
            disabled={amounts.some((a) => !a) || over || missingReference || run.isPending}
            loading={run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('done', { amount: formatAed(total) }), tone: 'success' });
                  onClose();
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
