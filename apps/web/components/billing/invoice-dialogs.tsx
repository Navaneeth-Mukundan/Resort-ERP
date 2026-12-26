'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { formatAed } from '@resort/shared';
import type { InvoiceRecord } from '@resort/shared';
import { parseAed } from '@/components/bookings/aed';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { billingApi } from '@/lib/api/hooks/billing';
import { useBookingMutation } from '@/lib/api/hooks/bookings';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { propertyPath } from '@/lib/shell/paths';
import { cn } from '@/lib/utils';

const SCOPES = ['amounts', 'whole'] as const;

/** Corrects an issued invoice: takes amounts off it, or cancels it so that a right one can be issued. */
export function CreditNoteDialog({ propertyId, slug, invoice, onClose }: { propertyId: string; slug: string; invoice: InvoiceRecord; onClose: () => void }) {
  const t = useTranslations('billing.creditNote');
  const router = useRouter();
  const message = useApiErrorMessage();
  const [scope, setScope] = useState<(typeof SCOPES)[number]>('amounts');
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [reason, setReason] = useState('');
  const left = invoice.lines.map((l) => l.total - l.credited);
  const remaining = invoice.total - invoice.credited;
  const typed = invoice.lines.map((_, i) => parseAed(amounts[i] ?? ''));
  const total = scope === 'whole' ? remaining : typed.reduce<number>((s, a) => s + (a ?? 0), 0);
  const bad = scope === 'amounts' && (typed.some((a, i) => a === null || a > Math.max(0, left[i]!)) || total > remaining);
  const run = useBookingMutation(() =>
    billingApi.credit(propertyId, invoice.id, scope === 'whole' ? { scope, reason } : { scope, reason, lines: typed.flatMap((amount, index) => (amount ? [{ index, amount }] : [])) }),
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{t('title', { number: invoice.number })}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <div className="mt-6 space-y-5">
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="sr-only">{t('scopeLabel')}</legend>
            {SCOPES.map((s) => (
              <label key={s} className={cn('flex cursor-pointer gap-3 rounded-panel border p-4 text-small', scope === s ? 'border-strong bg-surface-2' : 'border-default')}>
                <input type="radio" name="scope" className="mt-1 accent-ink" checked={scope === s} onChange={() => setScope(s)} />
                <span>
                  <span className="block text-body-strong text-ink">{t(`scopes.${s}.title`)}</span>
                  <span className="block text-muted">{t(`scopes.${s}.text`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {scope === 'amounts' ? (
            <ul className="divide-y divide-default border-y border-default">
              {invoice.lines.map((l, i) =>
                left[i]! > 0 ? (
                  <li key={i} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-48 flex-1 text-small">
                      <p className="text-ink">{l.description}</p>
                      <p className="text-muted">{t('left', { amount: formatAed(left[i]!) })}</p>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setAmounts({ ...amounts, [i]: (left[i]! / 100).toFixed(2) })}>{t('all')}</Button>
                    <Input
                      className="w-32"
                      dir="ltr"
                      inputMode="decimal"
                      aria-label={t('amountFor', { line: l.description })}
                      aria-invalid={typed[i] === null || typed[i]! > left[i]! ? true : undefined}
                      value={amounts[i] ?? ''}
                      onChange={(e) => setAmounts({ ...amounts, [i]: e.target.value })}
                    />
                  </li>
                ) : null,
              )}
            </ul>
          ) : null}
          <Field label={t('reason')} hint={t('reasonHint')}>{(p) => <Textarea {...p} rows={2} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />}</Field>
          <p aria-live="polite" className={bad ? 'text-small text-danger' : 'text-small text-ink'}>{bad ? t('tooMuch') : t('total', { amount: formatAed(total) })}</p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
          <Button
            disabled={bad || total <= 0 || reason.trim().length < 3 || run.isPending}
            loading={run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: (note) => {
                  toast({ title: t('done', { number: note.number }), tone: 'success' });
                  onClose();
                  router.push(propertyPath(slug, `billing/invoices/${note.id}`));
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

export function EmailInvoiceDialog({ propertyId, invoice, onClose }: { propertyId: string; invoice: InvoiceRecord; onClose: () => void }) {
  const t = useTranslations('billing.email');
  const message = useApiErrorMessage();
  const [to, setTo] = useState(invoice.customerEmail);
  const valid = /^\S+@\S+\.\S+$/.test(to.trim());
  const run = useBookingMutation(() => billingApi.email(propertyId, invoice.id, to.trim()));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogTitle>{t('title', { number: invoice.number })}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <div className="mt-6">
          <Field label={t('to')} invalid={to !== '' && !valid}>{(p) => <Input {...p} type="email" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
          <Button
            disabled={!valid || run.isPending}
            loading={run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('done', { to: to.trim() }), tone: 'success' });
                  onClose();
                },
                onError: (e) => toast({ title: message(e), tone: 'danger' }),
              })
            }
          >
            {t('send')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
