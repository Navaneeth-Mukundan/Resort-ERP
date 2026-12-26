'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Pencil, Plus } from 'lucide-react';
import { budgetFor, formatAed } from '@resort/shared';
import type { BudgetLine, ExpenseCategoryRecord } from '@resort/shared';
import { parseAed } from '@/components/bookings/aed';
import { MoneyText } from '@/components/kit/money-text';
import { StatCard } from '@/components/kit/stat-card';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { expensesApi, useBudgetReport, useExpenseCategories, useExpenseMutation } from '@/lib/api/hooks/expenses';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { cn } from '@/lib/utils';
import { toBox } from './expense-dialog';
import { LoadError, MonthStepper, isConflict, isNameTaken, useMonthName } from './parts';

export function BudgetTab({ propertyId }: { propertyId: string }) {
  const t = useTranslations('expenses.budget');
  const canEdit = useSession().can('expenses.approve');
  const [month, setMonth] = useState(useToday().slice(0, 7));
  const report = useBudgetReport(propertyId, month);
  const categories = useExpenseCategories(propertyId).data ?? [];
  const [editing, setEditing] = useState<string | null>(null);
  if (report.isPending) return <Skeleton className="h-96 w-full" />;
  if (report.isError) return <LoadError onRetry={() => void report.refetch()} />;
  const { rows, totals } = report.data;
  // Spending without a budget is shown on its own, so it does not eat up the budget of the others.
  const left = totals.budget - (totals.actual - totals.unbudgeted);
  const cell = 'py-3 ps-4 text-end';

  const row = (l: BudgetLine, child: boolean) => {
    const share = l.budget ? l.actual / l.budget : 0;
    const over = l.budget !== null && l.actual > l.budget;
    return (
      <tr key={l.categoryId} className={child ? '' : 'border-t border-default'}>
        <th scope="row" className={cn('min-w-48 py-3 text-start font-normal', child ? 'ps-6 text-muted' : 'text-body-strong text-ink')}>
          {l.name}
          {l.active ? null : <Badge className="ms-2">{t('off')}</Badge>}
        </th>
        <td className={cell}>{l.budget === null ? <span className="text-faint">{t('noBudget')}</span> : <MoneyText fils={l.budget} className={child ? 'text-muted' : 'text-ink'} />}</td>
        <td className={cell}>
          <MoneyText fils={l.actual} className={child ? 'text-muted' : 'text-ink'} />
          {l.pending > 0 ? <span className="block text-caption text-warning">{t('waiting', { amount: formatAed(l.pending) })}</span> : null}
        </td>
        <td className={cell}>{l.budget === null ? null : <span className={cn('tabular-nums', over ? 'text-danger' : 'text-ink')}>{over ? t('over', { amount: formatAed(l.actual - l.budget) }) : formatAed(l.budget - l.actual)}</span>}</td>
        <td className="w-48 py-3 ps-6">
          {l.budget ? (
            <div className="flex items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3" aria-hidden><div className={cn('h-full rounded-full', over ? 'bg-danger' : 'bg-accent')} style={{ width: `${Math.min(100, share * 100)}%` }} /></div>
              <span className="w-12 text-end text-caption tabular-nums text-muted">{t('share', { share })}</span>
            </div>
          ) : null}
        </td>
        {canEdit ? <td className="py-1.5 text-end"><Button variant="ghost" size="icon" aria-label={t('edit', { name: l.name })} onClick={() => setEditing(l.categoryId)}><Pencil className="size-4" aria-hidden /></Button></td> : null}
      </tr>
    );
  };

  return (
    <div className="space-y-gutter">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthStepper month={month} onChange={setMonth} />
        {canEdit ? <Button variant="secondary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden />{t('addCategory')}</Button> : null}
      </div>
      <div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t('total')} value={formatAed(totals.budget)} />
        <StatCard label={t('actual')} value={formatAed(totals.actual)} />
        <StatCard label={left < 0 ? t('overTotal') : t('left')} value={formatAed(Math.abs(left))} />
        <StatCard label={t('unbudgeted')} value={formatAed(totals.unbudgeted)} />
      </div>
      <Card>
        <p className="mb-3 text-small text-muted">{t('text')}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-small">
            <thead>
              <tr className="text-caption text-muted">
                <th scope="col" className="py-2 text-start font-normal">{t('category')}</th>
                {(['total', 'actual', 'left'] as const).map((k) => <th key={k} scope="col" className="py-2 ps-4 text-end font-normal">{t(k)}</th>)}
                <th scope="col" className="py-2 ps-6 text-start font-normal">{t('used')}</th>
                {canEdit ? <th className="py-2"><span className="sr-only">{t('actions')}</span></th> : null}
              </tr>
            </thead>
            <tbody>{rows.flatMap((r) => [row(r, false), ...r.children.map((c) => row(c, true))])}</tbody>
          </table>
        </div>
      </Card>
      {editing ? <CategoryDialog key={editing} propertyId={propertyId} month={month} categories={categories} {...(editing === 'new' ? {} : { category: categories.find((c) => c.id === editing)! })} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

/** Name, place and monthly budget of a category. The budget counts from the month on screen. */
export function CategoryDialog({ propertyId, month, categories, category, onClose }: { propertyId: string; month: string; categories: ExpenseCategoryRecord[]; category?: ExpenseCategoryRecord; onClose: () => void }) {
  const t = useTranslations('expenses.category');
  const message = useApiErrorMessage();
  const monthName = useMonthName();
  const current = category ? budgetFor(category.budgets, month) : null;
  const [name, setName] = useState(category?.name ?? '');
  const [parentId, setParent] = useState('');
  const [active, setActive] = useState(category?.active ?? true);
  const [box, setBox] = useState(current === null ? '' : toBox(current));
  const amount = box.trim() === '' ? null : parseAed(box);
  const invalid = box.trim() !== '' && amount === null;
  const save = useExpenseMutation(async () => {
    const saved = !category ? await expensesApi.createCategory(propertyId, { name, parentId: parentId || null }) : name.trim() !== category.name || active !== category.active ? await expensesApi.updateCategory(propertyId, category.id, { name, active }) : category;
    if (amount !== current) await expensesApi.setBudget(propertyId, saved.id, { from: month, amount });
    return saved.name;
  });
  const remove = useExpenseMutation(() => expensesApi.removeCategory(propertyId, category!.id));
  const done = {
    onSuccess: () => {
      toast({ title: t('saved', { name: name.trim() }), tone: 'success' as const });
      onClose();
    },
    onError: (e: unknown) => toast({ title: isNameTaken(e) ? t('taken') : isConflict(e) ? t('inUse') : message(e), tone: 'danger' as const }),
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{category ? t('editTitle') : t('title')}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <div className="mt-6 space-y-5">
          <Field label={t('name')}>{(p) => <Input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}</Field>
          {category ? null : (
            <Field label={t('parent')}>
              {(p) => (
                <Select {...p} value={parentId} onChange={(e) => setParent(e.target.value)}>
                  <option value="">{t('main')}</option>
                  {categories.filter((c) => !c.parentId && c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              )}
            </Field>
          )}
          <Field label={t('budget')} invalid={invalid} hint={t('budgetHint', { month: monthName(month) })}>{(p) => <Input {...p} dir="ltr" inputMode="decimal" placeholder={t('noBudget')} value={box} onChange={(e) => setBox(e.target.value)} />}</Field>
          {category ? (
            <label className="flex items-center gap-3 text-small text-ink">
              <Switch checked={active} onCheckedChange={setActive} />
              {t('active')}
            </label>
          ) : null}
        </div>
        <DialogFooter>
          {category ? <Button variant="danger" className="me-auto" loading={remove.isPending} onClick={() => remove.mutate(undefined, { ...done, onSuccess: () => { toast({ title: t('deleted', { name: category.name }), tone: 'success' }); onClose(); } })}>{t('delete')}</Button> : null}
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button disabled={!name.trim() || invalid} loading={save.isPending} onClick={() => save.mutate(undefined, done)}>{t('save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
