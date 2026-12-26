'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CircleCheck, LockOpen, Plus, Trash2, Wallet } from 'lucide-react';
import { formatAed, lastDayOf, monthOf } from '@resort/shared';
import type { PettyCashBook, PettyCashEntry } from '@resort/shared';
import { parseAed } from '@/components/bookings/aed';
import { useStamp } from '@/components/bookings/use-stamp';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { DatePicker } from '@/components/kit/date-picker';
import { EmptyState } from '@/components/kit/empty-state';
import { MoneyText } from '@/components/kit/money-text';
import { StatCard } from '@/components/kit/stat-card';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { expensesApi, useExpenseMutation, usePettyCash } from '@/lib/api/hooks/expenses';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { ExpenseDrawer } from './expense-drawer';
import { LoadError, MonthStepper, isConflict, useMonthName } from './parts';

export function PettyCashTab({ propertyId }: { propertyId: string }) {
  const t = useTranslations('expenses.petty');
  const locale = useLocale();
  const stamp = useStamp();
  const monthName = useMonthName();
  const message = useApiErrorMessage();
  const { can } = useSession();
  const canEdit = can('expenses.approve');
  const today = useToday();
  const [month, setMonth] = useState(monthOf(today));
  const [dialog, setDialog] = useState<'open' | 'top_up' | 'reconcile' | 'reopen' | null>(null);
  const [shown, setShown] = useState('');
  const [removing, setRemoving] = useState<PettyCashEntry | null>(null);
  const remove = useExpenseMutation((id: string) => expensesApi.removeEntry(propertyId, id));
  const query = usePettyCash(propertyId, month);
  if (query.isPending) return <Skeleton className="h-96 w-full" />;
  if (query.isError) return <LoadError onRetry={() => void query.refetch()} />;
  const book = query.data;
  const dialogs = (
    <>
      {dialog === 'open' || dialog === 'top_up' ? <AmountDialog propertyId={propertyId} kind={dialog} today={today} onSaved={(d) => setMonth(monthOf(d))} onClose={() => setDialog(null)} /> : null}
      {dialog === 'reconcile' ? <ReconcileDialog propertyId={propertyId} book={book} onClose={() => setDialog(null)} /> : null}
      {dialog === 'reopen' ? <ReopenDialog propertyId={propertyId} month={month} onClose={() => setDialog(null)} /> : null}
    </>
  );
  if (!book.started)
    return (
      <>
        <EmptyState icon={Wallet} title={t('notStarted')} {...(canEdit ? { action: <Button onClick={() => setDialog('open')}>{t('open')}</Button> } : {})} />
        {dialogs}
      </>
    );
  const cell = 'py-3 pe-4 align-top';
  const r = book.reconciliation;
  return (
    <div className="space-y-gutter">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthStepper month={month} max={monthOf(today)} onChange={setMonth} />
        {canEdit ? <Button variant="secondary" onClick={() => setDialog('top_up')}><Plus className="size-4" aria-hidden />{t('topUp')}</Button> : null}
      </div>
      {book.balance < 0 ? <p role="alert" className="rounded-panel bg-danger-soft p-4 text-small text-danger">{t('short', { amount: formatAed(-book.balance) })}</p> : null}
      <div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t('now')} value={formatAed(book.balance)} />
        <StatCard label={t('opening')} value={formatAed(book.opening)} />
        <StatCard label={t('in')} value={formatAed(book.in)} />
        <StatCard label={t('out')} value={formatAed(book.out)} />
      </div>
      <div className="grid items-start gap-gutter lg:grid-cols-12">
        <Card className="lg:col-span-8">
          <CardTitle>{t('book', { month: monthName(month) })}</CardTitle>
          {book.entries.length === 0 ? <EmptyState icon={Wallet} title={t('none')} /> : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-small">
                <thead>
                  <tr className="text-caption text-muted">
                    <th scope="col" className="py-2 pe-4 text-start font-normal">{t('date')}</th>
                    <th scope="col" className="py-2 pe-4 text-start font-normal">{t('entry')}</th>
                    <th scope="col" className="py-2 pe-4 text-end font-normal">{t('amount')}</th>
                    <th scope="col" className="py-2 text-end font-normal">{t('balance')}</th>
                    {canEdit ? <th className="py-2"><span className="sr-only">{t('actions')}</span></th> : null}
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-default">
                    <td className={`${cell} whitespace-nowrap tabular-nums text-muted`}>{formatDay(`${month}-01`, locale)}</td>
                    <td className={`${cell} text-muted`} colSpan={2}>{t('carried')}</td>
                    <td className="py-3 text-end align-top"><MoneyText fils={book.opening} className="text-muted" /></td>
                    {canEdit ? <td /> : null}
                  </tr>
                  {book.entries.map((e) => (
                    <tr key={e.id} className="border-t border-default">
                      <td className={`${cell} whitespace-nowrap tabular-nums text-ink`}>{formatDay(e.date, locale)}</td>
                      <td className={cell}>
                        {e.kind === 'expense' ? <button type="button" className="rounded-xs text-start text-body-strong text-ink hover:underline" onClick={() => setShown(e.id)}>{t('expense', { name: e.text, number: e.number })}</button> : <span className="text-body-strong text-ink">{t(`kinds.${e.kind}`)}</span>}
                        {e.pending ? <Badge tone="warning" className="ms-2">{t('pending')}</Badge> : null}
                        <span className="block text-muted">{e.kind !== 'expense' && e.text ? t('noteBy', { note: e.text, by: e.by }) : e.by}</span>
                      </td>
                      <td className={`${cell} whitespace-nowrap text-end`}><MoneyText fils={e.amount} showPlus className={e.amount > 0 ? 'text-success' : 'text-ink'} /></td>
                      <td className="whitespace-nowrap py-3 text-end align-top"><MoneyText fils={e.balance} className={e.balance < 0 ? undefined : 'text-ink'} /></td>
                      {canEdit ? <td className="py-1.5 text-end align-top">{e.removable ? <Button variant="ghost" size="icon" aria-label={t('removeOf', { amount: formatAed(e.amount), day: formatDay(e.date, locale) })} onClick={() => setRemoving(e)}><Trash2 className="size-4" aria-hidden /></Button> : null}</td> : null}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-strong">
                    <th scope="row" colSpan={3} className="py-3 pe-4 text-start text-body-strong text-ink">{t('closing')}</th>
                    <td className="py-3 text-end"><MoneyText fils={book.closing} className="text-body-strong" /></td>
                    {canEdit ? <td /> : null}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </Card>
        <Card className="space-y-4 lg:col-span-4">
          <CardTitle>{t('reconciliation')}</CardTitle>
          {r ? (
            <>
              <Badge tone="success"><CircleCheck className="size-3.5" aria-hidden />{t('done')}</Badge>
              <p className="text-small text-ink">{r.counted === r.expected ? t('matched', { counted: formatAed(r.counted) }) : r.counted < r.expected ? t('less', { counted: formatAed(r.counted), difference: formatAed(r.expected - r.counted) }) : t('more', { counted: formatAed(r.counted), difference: formatAed(r.counted - r.expected) })}</p>
              {r.notes ? <p className="text-small text-muted">{r.notes}</p> : null}
              <p className="text-caption text-muted">{t('doneBy', { by: r.by, at: stamp(r.at) })}</p>
              {can('expenses.override') ? book.lockedThrough === lastDayOf(month) ? <Button variant="secondary" size="sm" onClick={() => setDialog('reopen')}><LockOpen className="size-4" aria-hidden />{t('reopen')}</Button> : <p className="text-caption text-muted">{t('reopenLater')}</p> : null}
            </>
          ) : (
            <>
              <p className="text-small text-muted">{t(`blocked.${book.blocked ?? 'ready'}`, { month: monthName(month), day: formatDay(lastDayOf(month), locale) })}</p>
              {canEdit && !book.blocked ? <Button onClick={() => setDialog('reconcile')}>{t('reconcile')}</Button> : null}
            </>
          )}
        </Card>
      </div>
      {dialogs}
      {shown ? <ExpenseDrawer propertyId={propertyId} id={shown} onClose={() => setShown('')} /> : null}
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('removeTitle')}
        description={removing ? t('removeText', { amount: formatAed(removing.amount), day: formatDay(removing.date, locale) }) : ''}
        confirmLabel={t('remove')}
        danger
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null), onError: (e) => toast({ title: isConflict(e) ? t('removeConflict') : message(e), tone: 'danger' }) })}
      />
    </div>
  );
}

function AmountDialog({ propertyId, kind, today, onSaved, onClose }: { propertyId: string; kind: 'open' | 'top_up'; today: string; onSaved: (date: string) => void; onClose: () => void }) {
  const t = useTranslations(`expenses.petty.dialogs.${kind}`);
  const tp = useTranslations('expenses.petty');
  const message = useApiErrorMessage();
  const [box, setBox] = useState('');
  const [date, setDate] = useState(today);
  const [notes, setNotes] = useState('');
  const amount = parseAed(box);
  const save = useExpenseMutation(() => (kind === 'open' ? expensesApi.openPettyCash(propertyId, { date, amount: amount! }) : expensesApi.topUp(propertyId, { date, amount: amount!, notes })));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          <Field label={tp('amountAed')} invalid={amount === null}>{(p) => <Input {...p} dir="ltr" inputMode="decimal" placeholder="0.00" value={box} onChange={(e) => setBox(e.target.value)} />}</Field>
          <Field label={tp('date')}>{(p) => <DatePicker {...p} value={date} max={today} onChange={(v) => v && setDate(v)} />}</Field>
          {kind === 'top_up' ? <Field label={tp('note')} className="sm:col-span-2">{(p) => <Input {...p} value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} />}</Field> : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{tp('cancel')}</Button>
          <Button
            disabled={amount === null || box.trim() === '' || (kind === 'top_up' && amount === 0)}
            loading={save.isPending}
            onClick={() =>
              save.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('done', { amount: formatAed(amount!) }), tone: 'success' });
                  onSaved(date);
                  onClose();
                },
                onError: (e) => toast({ title: isConflict(e) ? tp('dayConflict') : message(e), tone: 'danger' }),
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

function ReconcileDialog({ propertyId, book, onClose }: { propertyId: string; book: PettyCashBook; onClose: () => void }) {
  const t = useTranslations('expenses.petty.dialogs.reconcile');
  const tp = useTranslations('expenses.petty');
  const monthName = useMonthName();
  const message = useApiErrorMessage();
  const [box, setBox] = useState('');
  const [notes, setNotes] = useState('');
  // The balance the person is shown: when the book changes meanwhile, the server refuses and they look again.
  const [expected] = useState(book.closing);
  const counted = box.trim() === '' ? null : parseAed(box);
  const difference = counted === null ? 0 : counted - expected;
  const month = monthName(book.month);
  const save = useExpenseMutation(() => expensesApi.reconcile(propertyId, { month: book.month, counted: counted!, expected, notes }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{t('title', { month })}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <div className="mt-6 space-y-5">
          <p className="text-small text-ink">{t('expected', { amount: formatAed(expected) })}</p>
          <Field label={t('counted')} invalid={box.trim() !== '' && counted === null}>{(p) => <Input {...p} dir="ltr" inputMode="decimal" placeholder="0.00" value={box} onChange={(e) => setBox(e.target.value)} />}</Field>
          {counted !== null ? <p aria-live="polite" className={difference === 0 ? 'text-small text-success' : 'text-small text-warning'}>{difference === 0 ? t('matches') : difference < 0 ? t('missing', { amount: formatAed(-difference) }) : t('extra', { amount: formatAed(difference) })}</p> : null}
          <Field label={tp('note')} {...(difference !== 0 ? { hint: t('explain') } : {})}>{(p) => <Textarea {...p} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />}</Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{tp('cancel')}</Button>
          <Button
            disabled={counted === null || (difference !== 0 && !notes.trim())}
            loading={save.isPending}
            onClick={() =>
              save.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('done', { month }), tone: 'success' });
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

function ReopenDialog({ propertyId, month, onClose }: { propertyId: string; month: string; onClose: () => void }) {
  const t = useTranslations('expenses.petty.dialogs.reopen');
  const tp = useTranslations('expenses.petty');
  const name = useMonthName()(month);
  const message = useApiErrorMessage();
  const [reason, setReason] = useState('');
  const save = useExpenseMutation(() => expensesApi.reopen(propertyId, { month, reason }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{t('title', { month: name })}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <Field label={t('reason')} className="mt-6">{(p) => <Textarea {...p} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />}</Field>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{tp('cancel')}</Button>
          <Button
            variant="danger"
            disabled={reason.trim().length < 3}
            loading={save.isPending}
            onClick={() =>
              save.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('done', { month: name }), tone: 'success' });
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
