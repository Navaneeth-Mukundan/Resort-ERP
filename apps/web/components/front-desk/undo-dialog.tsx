'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { bookingsApi, useStayMutation } from '@/lib/api/hooks/bookings';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { propertyPath } from '@/lib/shell/paths';
import type { StayDialogProps } from './stay-parts';

/** Takes back today's check-in or check-out, with a reason. Once a tax invoice exists it says how to cancel that first. */
export function UndoDialog({ booking, line, propertyId, slug, onClose }: StayDialogProps) {
  const what = line.stayState === 'checked_out' ? 'checkOut' : 'checkIn';
  const t = useTranslations('frontDesk.undo');
  const message = useApiErrorMessage();
  const [reason, setReason] = useState('');
  const run = useStayMutation(() => (what === 'checkOut' ? bookingsApi.undoCheckOut : bookingsApi.undoCheckIn)(propertyId, booking.id, line.lineId, reason));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogTitle>{t(`${what}.title`, { unit: line.unitName })}</DialogTitle>
        <DialogDescription>{booking.invoice ? t('invoiced', { number: booking.invoice.number }) : t(`${what}.text`, { guest: booking.guest.name })}</DialogDescription>
        {booking.invoice ? null : (
          <div className="mt-6"><Field label={t('reason')} hint={t('reasonHint')}>{(p) => <Textarea {...p} rows={2} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />}</Field></div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
          {booking.invoice ? (
            <Button asChild><Link href={propertyPath(slug, `billing/invoices/${booking.invoice.id}`)}>{t('openInvoice')}</Link></Button>
          ) : (
            <Button
              disabled={reason.trim().length < 3 || run.isPending}
              loading={run.isPending}
              onClick={() =>
                run.mutate(undefined, {
                  onSuccess: () => {
                    toast({ title: t(`${what}.done`), tone: 'success' });
                    onClose();
                  },
                  onError: (e) => toast({ title: message(e), tone: 'danger' }),
                })
              }
            >
              {t(`${what}.confirm`)}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
