'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { formatAed } from '@resort/shared';
import type { BookingRecord } from '@resort/shared';
import { parseAed } from '@/components/bookings/aed';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { bookingsApi, useBookingMutation, usePreviewChange } from '@/lib/api/hooks/bookings';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';

/**
 * Adds one charge to a booking, with the new total shown before it is saved. `suggestion` is the property's early or
 * late fee: one click fills it in, and both the name and the amount can still be changed for this booking.
 */
export function ChargeBox({ booking, propertyId, suggestion }: { booking: BookingRecord; propertyId: string; suggestion?: { name: string; amount: number; hint: string } }) {
  const t = useTranslations('frontDesk.charge');
  const message = useApiErrorMessage();
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const fils = parseAed(amount);
  const input = name.trim() && fils ? { extras: [...booking.extras, { name: name.trim(), quantity: 1, unitPrice: fils, mode: 'per_stay' as const }] } : null;
  const preview = usePreviewChange(propertyId, booking.id, input);
  const p = input && !preview.isPlaceholderData ? preview.data : undefined;
  const add = useBookingMutation(() => bookingsApi.modify(propertyId, booking.id, { ...input!, ...(p?.requiresConfirmation ? { confirmTotal: p.after.grandTotal } : {}) }));

  if (booking.invoice) return <p className="text-small text-muted">{t('invoiced', { number: booking.invoice.number })}</p>;
  return (
    <div className="space-y-3">
      {suggestion ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-small text-muted">{suggestion.hint}</p>
          {suggestion.amount > 0 ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setName(suggestion.name);
                setAmount((suggestion.amount / 100).toFixed(2));
              }}
            >
              {t('use', { name: suggestion.name, amount: formatAed(suggestion.amount) })}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <Field label={t('name')}>{(p2) => <Input {...p2} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('amount')} invalid={fils === null}>{(p2) => <Input {...p2} dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
      </div>
      {preview.isError && input ? <p role="alert" className="text-small text-danger">{message(preview.error)}</p> : null}
      {input ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-small text-ink" aria-live="polite">{p ? t('newTotal', { total: formatAed(p.after.grandTotal), balance: formatAed(p.balanceAfter) }) : null}</p>
          <Button
            variant="secondary"
            disabled={!p || add.isPending}
            loading={add.isPending}
            onClick={() =>
              add.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('added', { name: name.trim() }), tone: 'success' });
                  setName('');
                  setAmount('');
                },
                onError: (e) => toast({ title: message(e), tone: 'danger' }),
              })
            }
          >
            <Plus className="size-4" aria-hidden />
            {t('add')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
