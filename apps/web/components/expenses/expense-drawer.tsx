'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Check, FileText, Pencil, Trash2, Wallet, X } from 'lucide-react';
import { MAX_RECEIPTS, formatAed } from '@resort/shared';
import type { ExpenseRecord } from '@resort/shared';
import { useStamp } from '@/components/bookings/use-stamp';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { Drawer } from '@/components/kit/drawer';
import { FileDropzone } from '@/components/kit/file-dropzone';
import { KeyValueList } from '@/components/kit/key-value-list';
import { MoneyText } from '@/components/kit/money-text';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { expensesApi, useExpense, useExpenseMutation } from '@/lib/api/hooks/expenses';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { ExpenseDialog, RECEIPT_ACCEPT } from './expense-dialog';
import { ExpenseStatusBadge, LoadError } from './parts';

/** Approve with one click; rejecting asks why. */
export function DecisionButtons({ propertyId, expense, size = 'md' }: { propertyId: string; expense: ExpenseRecord; size?: 'sm' | 'md' }) {
  const t = useTranslations('expenses.decision');
  const message = useApiErrorMessage();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const run = useExpenseMutation((approve: boolean) => expensesApi.decide(propertyId, expense.id, approve ? { decision: 'approve', updatedAt: expense.updatedAt } : { decision: 'reject', reason, updatedAt: expense.updatedAt }));
  const decide = (approve: boolean) =>
    run.mutate(approve, {
      onSuccess: () => {
        toast({ title: approve ? t('approved', { number: expense.number }) : t('rejected', { number: expense.number }), tone: 'success' });
        setRejecting(false);
      },
      onError: (e) => toast({ title: message(e), tone: 'danger' }),
    });
  return (
    <>
      <Button variant="secondary" size={size} disabled={run.isPending} aria-label={t('rejectOf', { number: expense.number })} onClick={() => setRejecting(true)}><X className="size-4" aria-hidden />{t('reject')}</Button>
      <Button size={size} loading={run.isPending && !rejecting} disabled={run.isPending} aria-label={t('approveOf', { number: expense.number })} onClick={() => decide(true)}><Check className="size-4" aria-hidden />{t('approve')}</Button>
      {rejecting ? (
        <Dialog open onOpenChange={setRejecting}>
          <DialogContent>
            <DialogTitle>{t('rejectTitle', { number: expense.number })}</DialogTitle>
            <DialogDescription>{t('rejectText', { amount: formatAed(expense.amount), by: expense.submittedBy })}</DialogDescription>
            <Field label={t('reason')} className="mt-6">{(p) => <Textarea {...p} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />}</Field>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setRejecting(false)}>{t('cancel')}</Button>
              <Button variant="danger" disabled={reason.trim().length < 3} loading={run.isPending} onClick={() => decide(false)}>{t('reject')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

export function ExpenseDrawer({ propertyId, id, onClose }: { propertyId: string; id: string; onClose: () => void }) {
  const t = useTranslations('expenses.detail');
  const tm = useTranslations('expenses.methods');
  const locale = useLocale();
  const stamp = useStamp();
  const message = useApiErrorMessage();
  const canApprove = useSession().can('expenses.approve');
  const td = useTranslations('expenses.decision');
  const query = useExpense(propertyId, id);
  const [dialog, setDialog] = useState<'edit' | 'pay' | 'delete' | null>(null);
  const fail = (e: unknown) => toast({ title: message(e), tone: 'danger' });
  const upload = useExpenseMutation(async (files: File[]) => {
    for (const f of files) await expensesApi.addReceipt(propertyId, id, f);
  });
  const removeReceipt = useExpenseMutation((fileId: string) => expensesApi.removeReceipt(propertyId, id, fileId));
  const remove = useExpenseMutation(async () => {
    await expensesApi.remove(propertyId, id);
    // Closed before the refresh, which would look for the deleted expense.
    toast({ title: t('deleted', { number: e?.number ?? '' }), tone: 'success' });
    onClose();
  });
  const e = query.data;
  const canPay = e && e.editable && !e.paid && e.status !== 'rejected';

  return (
    <>
      <Drawer
        open
        onOpenChange={(o) => !o && onClose()}
        title={e?.number ?? t('title')}
        {...(e ? { description: e.parentName ? t('category', { parent: e.parentName, name: e.categoryName }) : e.categoryName } : {})}
        footer={
          !e ? null : e.approvable ? (
            <DecisionButtons propertyId={propertyId} expense={e} />
          ) : canPay ? (
            <Button onClick={() => setDialog('pay')}><Wallet className="size-4" aria-hidden />{t('markPaid')}</Button>
          ) : null
        }
      >
        {query.isError ? <LoadError onRetry={() => void query.refetch()} /> : !e ? <Skeleton className="h-64 w-full" /> : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <MoneyText fils={e.amount} className="font-display text-kpi-sm text-ink" />
              <ExpenseStatusBadge status={e.status} />
            </div>
            {e.status === 'rejected' ? <p className="rounded-panel bg-danger-soft p-4 text-small text-danger">{t('rejected', { by: e.decidedBy, reason: e.rejectReason })}</p> : null}
            <KeyValueList
              items={[
                { label: t('date'), value: formatDay(e.date, locale) },
                { label: t('vendor'), value: e.vendorName ?? t('noVendor') },
                { label: t('vat'), value: e.vat === 0 ? t('noVat') : e.vatRecoverable ? t('vatBack', { vat: formatAed(e.vat) }) : t('vatCost', { vat: formatAed(e.vat) }) },
                { label: t('cost'), value: formatAed(e.cost) },
                { label: t('payment'), value: e.paid && e.method ? t('paid', { method: tm(e.method), day: formatDay(e.paidOn!, locale) }) : <span className="text-warning">{t('unpaid')}</span> },
                { label: t('submitted'), value: t('byAt', { by: e.submittedBy, at: stamp(e.submittedAt) }) },
                ...(e.decidedAt && e.status === 'approved' ? [{ label: t('approved'), value: e.autoApproved ? t('auto') : t('byAt', { by: e.decidedBy, at: stamp(e.decidedAt) }) }] : []),
              ]}
            />
            {e.status === 'pending' && canApprove && !e.approvable ? <p className="rounded-panel bg-warning-soft p-4 text-small text-warning">{td('other')}</p> : null}
            {e.notes ? <p className="whitespace-pre-line text-small text-ink">{e.notes}</p> : null}
            {e.locked ? <p className="text-caption text-muted">{t('locked')}</p> : null}
            <section className="space-y-3">
              <h3 className="text-body-strong text-ink">{t('receipts')}</h3>
              {e.receipts.length === 0 ? <p className="text-small text-muted">{t('noReceipts')}</p> : (
                <ul className="space-y-2">
                  {e.receipts.map((r) => (
                    <li key={r.id} className="flex items-center gap-3 rounded-panel bg-surface-2 px-4 py-3">
                      <FileText className="size-4 shrink-0 text-faint" aria-hidden />
                      <a href={r.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-small text-ink hover:underline">{r.name}</a>
                      {e.editable ? <button type="button" disabled={removeReceipt.isPending} aria-label={t('removeReceipt', { name: r.name })} onClick={() => removeReceipt.mutate(r.id, { onError: fail })} className="rounded-full p-1 text-faint hover:text-ink"><X className="size-4" aria-hidden /></button> : null}
                    </li>
                  ))}
                </ul>
              )}
              {e.editable && e.receipts.length < MAX_RECEIPTS ? <FileDropzone className="py-5" multiple accept={RECEIPT_ACCEPT} label={upload.isPending ? t('uploading') : t('addReceipt')} onFiles={(f) => upload.mutate(f, { onError: fail })} /> : null}
            </section>
            {e.editable ? (
              <div className="flex flex-wrap gap-3 border-t border-default pt-5">
                <Button variant="secondary" size="sm" onClick={() => setDialog('edit')}><Pencil className="size-4" aria-hidden />{t('edit')}</Button>
                {e.locked ? null : <Button variant="danger" size="sm" onClick={() => setDialog('delete')}><Trash2 className="size-4" aria-hidden />{t('delete')}</Button>}
              </div>
            ) : null}
          </div>
        )}
      </Drawer>
      {e && (dialog === 'edit' || dialog === 'pay') ? <ExpenseDialog propertyId={propertyId} expense={e} markPaid={dialog === 'pay'} onClose={() => setDialog(null)} /> : null}
      {e ? (
        <ConfirmDialog
          open={dialog === 'delete'}
          onOpenChange={(o) => !o && setDialog(null)}
          title={t('deleteTitle', { number: e.number })}
          description={t('deleteText', { amount: formatAed(e.amount) })}
          confirmLabel={t('delete')}
          danger
          loading={remove.isPending}
          onConfirm={() => remove.mutate(undefined, { onError: fail })}
        />
      ) : null}
    </>
  );
}
