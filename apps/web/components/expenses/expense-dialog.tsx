'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Paperclip, Plus, X } from 'lucide-react';
import { EXPENSE_METHODS, MAX_RECEIPTS, formatAed, monthOf, needsApproval, vatInside } from '@resort/shared';
import type { ExpenseInput, ExpenseMethod, ExpenseRecord } from '@resort/shared';
import { parseAed } from '@/components/bookings/aed';
import { DatePicker } from '@/components/kit/date-picker';
import { FileDropzone } from '@/components/kit/file-dropzone';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { expensesApi, useExpenseCategories, useExpenseMutation, useExpenseSettings, usePettyCash, useVendors } from '@/lib/api/hooks/expenses';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useProperty } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { todayString } from '@/lib/dates';
import { CategoryOptions, isConflict } from './parts';
import { VendorDialog } from './vendor-dialog';

export const RECEIPT_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';
export const toBox = (fils: number): string => (fils / 100).toFixed(2);
type VatMode = 'none' | 'included' | 'other';

export interface ExpenseDialogProps {
  propertyId: string;
  /** The expense to change; without it a new one is added. */
  expense?: ExpenseRecord;
  /** Opened to record that it was paid. */
  markPaid?: boolean;
  onClose: () => void;
}

/** Adds or changes an expense. Receipts are sent after it is saved, one by one. */
export function ExpenseDialog({ propertyId, expense, markPaid = false, onClose }: ExpenseDialogProps) {
  const t = useTranslations('expenses.dialog');
  const tm = useTranslations('expenses.methods');
  const message = useApiErrorMessage();
  const { can } = useSession();
  const today = useToday();
  const registered = useProperty(propertyId).data?.taxProfile.vatRegistered ?? false;
  const categories = useExpenseCategories(propertyId).data ?? [];
  const vendors = useVendors(propertyId).data ?? [];
  const threshold = useExpenseSettings(propertyId).data?.approvalThreshold;
  // The calendar day can be ahead of the business day, when last night has not been closed yet.
  const latest = today > todayString() ? today : todayString();

  const [amount, setAmount] = useState(expense ? toBox(expense.amount) : '');
  const [date, setDate] = useState(expense?.date ?? today);
  const [categoryId, setCategory] = useState(expense?.categoryId ?? '');
  const [vendorId, setVendor] = useState(expense?.vendorId ?? '');
  const [vatMode, setVatMode] = useState<VatMode>(!expense || expense.vat === 0 ? 'none' : expense.vat === vatInside(expense.amount) ? 'included' : 'other');
  const [vatBox, setVatBox] = useState(expense?.vat ? toBox(expense.vat) : '');
  /** Null until someone decides: a registered property can claim it back. */
  const [claim, setClaim] = useState<boolean | null>(expense && expense.vat > 0 ? expense.vatRecoverable : null);
  const recoverable = claim ?? registered;
  const [paid, setPaid] = useState(markPaid || (expense?.paid ?? false));
  const [method, setMethod] = useState<ExpenseMethod>(expense?.method ?? 'card');
  const [paidOn, setPaidOn] = useState(expense?.paidOn ?? (markPaid ? today : ''));
  const [notes, setNotes] = useState(expense?.notes ?? '');
  const [files, setFiles] = useState<File[]>([]);
  const [addingVendor, setAddingVendor] = useState(false);
  const [touched, setTouched] = useState(false);

  const fils = parseAed(amount);
  const vat = vatMode === 'none' ? 0 : vatMode === 'included' ? vatInside(fils ?? 0) : parseAed(vatBox);
  const petty = paid && method === 'petty_cash';
  const box = usePettyCash(propertyId, monthOf(today), petty && can('expenses.view')).data;
  // What this expense already took from the box is given back first.
  const before = expense?.paid && expense.method === 'petty_cash' && expense.status !== 'rejected' ? expense.amount : 0;
  const left = box?.started ? box.balance + before - (fils ?? 0) : null;
  const waits = threshold !== undefined && Boolean(fils) && needsApproval(fils!, threshold) && expense?.status !== 'approved';
  const locked = expense?.locked ?? false;
  const room = MAX_RECEIPTS - (expense?.receipts.length ?? 0);
  const problems = { amount: !fils, category: !categoryId, vat: vat === null || (Boolean(fils) && vat >= fils!) };
  const invalid = Object.values(problems).some(Boolean);

  const save = useExpenseMutation(async () => {
    const input = { date, categoryId, vendorId: vendorId || null, amount: fils!, vat: vat!, vatRecoverable: vat! > 0 && recoverable, paid, method: paid ? method : null, paidOn: paid ? paidOn || date : null, notes } satisfies ExpenseInput;
    const saved = expense ? await expensesApi.update(propertyId, expense.id, { ...input, updatedAt: expense.updatedAt }) : await expensesApi.create(propertyId, input);
    const failed: string[] = [];
    for (const file of files) await expensesApi.addReceipt(propertyId, saved.id, file).catch(() => failed.push(file.name));
    return { saved, failed };
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{expense ? t('editTitle', { number: expense.number }) : t('title')}</DialogTitle>
        <DialogDescription>{locked ? t('locked') : expense?.status === 'rejected' ? t('resubmit') : t('text')}</DialogDescription>
        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          <Field label={t('amount')} invalid={touched && problems.amount} hint={t('amountHint')}>{(p) => <Input {...p} dir="ltr" inputMode="decimal" placeholder="0.00" disabled={locked} value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
          <Field label={t('date')}>{(p) => <DatePicker {...p} value={date} max={latest} onChange={(v) => v && setDate(v)} />}</Field>
          <Field label={t('category')} invalid={touched && problems.category}>
            {(p) => (
              <Select {...p} value={categoryId} onChange={(e) => setCategory(e.target.value)}>
                <option value="">{t('choose')}</option>
                <CategoryOptions categories={categories} keep={expense?.categoryId} />
              </Select>
            )}
          </Field>
          <Field label={t('vendor')}>
            {(p) => (
              <div className="flex gap-2">
                <Select
                  {...p}
                  value={vendorId}
                  onChange={(e) => {
                    setVendor(e.target.value);
                    const usual = vendors.find((v) => v.id === e.target.value)?.categoryId;
                    if (usual && !categoryId) setCategory(usual);
                  }}
                >
                  <option value="">{t('noVendor')}</option>
                  {vendors.filter((v) => v.active || v.id === expense?.vendorId).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </Select>
                {can('expenses.approve') ? <Button variant="secondary" size="icon" aria-label={t('newVendor')} onClick={() => setAddingVendor(true)}><Plus className="size-4" aria-hidden /></Button> : null}
              </div>
            )}
          </Field>
          <Field label={t('vat')} invalid={touched && problems.vat} {...(vat ? { hint: t('vatHint', { vat: formatAed(vat) }) } : {})}>
            {(p) => (
              <div className="flex gap-2">
                <Select {...p} value={vatMode} onChange={(e) => setVatMode(e.target.value as VatMode)}>
                  {(['none', 'included', 'other'] as const).map((m) => <option key={m} value={m}>{t(`vatModes.${m}`)}</option>)}
                </Select>
                {vatMode === 'other' ? <Input aria-label={t('vatAmount')} dir="ltr" inputMode="decimal" placeholder="0.00" value={vatBox} onChange={(e) => setVatBox(e.target.value)} /> : null}
              </div>
            )}
          </Field>
          {vatMode !== 'none' ? (
            <label className="flex items-start gap-3 self-center text-small text-ink">
              <Checkbox checked={recoverable} onCheckedChange={(v) => setClaim(v === true)} />
              <span>{t('recoverable')}<span className="block text-caption text-faint">{t('recoverableHint')}</span></span>
            </label>
          ) : <span className="hidden sm:block" />}
          <div className="space-y-2 sm:col-span-2">
            <SegmentedControl aria-label={t('payment')} value={paid ? 'paid' : 'unpaid'} onValueChange={(v) => !locked && setPaid(v === 'paid')} options={[{ value: 'unpaid', label: t('unpaid') }, { value: 'paid', label: t('paid') }]} />
          </div>
          {paid ? (
            <>
              <Field label={t('method')} {...(petty && left !== null ? { hint: left < 0 ? t('pettyShort', { amount: formatAed(-left) }) : t('pettyLeft', { amount: formatAed(left) }) } : petty && box && !box.started ? { hint: t('pettyClosed') } : {})}>
                {(p) => (
                  <Select {...p} value={method} disabled={locked} onChange={(e) => setMethod(e.target.value as ExpenseMethod)}>
                    {EXPENSE_METHODS.map((m) => <option key={m} value={m}>{tm(m)}</option>)}
                  </Select>
                )}
              </Field>
              <Field label={t('paidOn')}>{(p) => <DatePicker {...p} value={paidOn || date} max={latest} disabled={locked} onChange={(v) => v && setPaidOn(v)} />}</Field>
            </>
          ) : null}
          <Field label={t('notes')} className="sm:col-span-2">{(p) => <Textarea {...p} value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />}</Field>
          <div className="space-y-3 sm:col-span-2">
            <p className="text-small text-muted">{t('receipts')}</p>
            {files.length < room ? <FileDropzone className="py-5" multiple accept={RECEIPT_ACCEPT} label={t('receiptsLabel')} hint={t('receiptsHint', { count: room })} onFiles={(f) => setFiles([...files, ...f].slice(0, room))} /> : null}
            {files.length > 0 ? (
              <ul className="space-y-2">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center gap-3 text-small text-ink">
                    <Paperclip className="size-4 shrink-0 text-faint" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <button type="button" aria-label={t('removeFile', { name: f.name })} onClick={() => setFiles(files.filter((_, n) => n !== i))} className="rounded-full p-1 text-faint hover:text-ink"><X className="size-4" aria-hidden /></button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
        {fils && threshold !== undefined && expense?.status !== 'approved' ? (
          <p aria-live="polite" className="mt-5 text-small text-muted">{waits ? t('waits', { limit: formatAed(threshold) }) : t('immediate', { limit: formatAed(threshold) })}</p>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button
            loading={save.isPending}
            onClick={() => {
              setTouched(true);
              if (invalid) return;
              save.mutate(undefined, {
                onSuccess: ({ saved, failed }) => {
                  toast({ title: saved.status === 'pending' ? t('sent', { number: saved.number }) : t('saved', { number: saved.number }), tone: 'success' });
                  if (failed.length > 0) toast({ title: t('receiptFailed', { count: failed.length }), description: failed.join(', '), tone: 'warning', duration: 10_000 });
                  onClose();
                },
                onError: (e) => toast({ title: isConflict(e) && (petty || before > 0) ? t('pettyConflict') : message(e), tone: 'danger' }),
              });
            }}
          >
            {waits ? t('submit') : t('save')}
          </Button>
        </DialogFooter>
        {addingVendor ? <VendorDialog propertyId={propertyId} onSaved={(v) => { setVendor(v.id); if (v.categoryId && !categoryId) setCategory(v.categoryId); }} onClose={() => setAddingVendor(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}
