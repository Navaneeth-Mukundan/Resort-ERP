'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { Ban, ChevronLeft, ChevronRight, CircleCheck, Clock } from 'lucide-react';
import { addDays, lastDayOf, monthOf } from '@resort/shared';
import type { ExpenseCategoryRecord, ExpenseStatus } from '@resort/shared';
import { ErrorState } from '@/components/kit/error-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { isApiError } from '@/lib/api/errors';
import { dayToDate } from '@/lib/dates';

const STATUS = { pending: ['warning', Clock], approved: ['success', CircleCheck], rejected: ['danger', Ban] } as const;

export function ExpenseStatusBadge({ status }: { status: ExpenseStatus }) {
  const t = useTranslations('expenses.status');
  const [tone, Icon] = STATUS[status];
  return <Badge tone={tone}><Icon className="size-3.5 shrink-0" aria-hidden />{t(status)}</Badge>;
}

export const isConflict = (e: unknown): boolean => isApiError(e) && e.code === 'conflict';
/** The name of a category or vendor is already used. */
export const isNameTaken = (e: unknown): boolean => isApiError(e) && Boolean(e.fields?.name);

export function LoadError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('expenses');
  return <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={onRetry}>{t('retry')}</Button>} />;
}

export function useMonthName() {
  const format = useFormatter();
  return (month: string): string => format.dateTime(dayToDate(`${month}-01`), { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** One month back or forward. `max`: the last month that can be shown. */
export function MonthStepper({ month, max, onChange }: { month: string; max?: string; onChange: (month: string) => void }) {
  const t = useTranslations('expenses.month');
  const name = useMonthName();
  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="icon" aria-label={t('previous')} onClick={() => onChange(monthOf(addDays(`${month}-01`, -1)))}><ChevronLeft className="size-4 rtl:rotate-180" aria-hidden /></Button>
      <p aria-live="polite" className="min-w-36 text-center text-body-strong text-ink">{name(month)}</p>
      <Button variant="ghost" size="icon" aria-label={t('next')} disabled={Boolean(max && month >= max)} onClick={() => onChange(monthOf(addDays(lastDayOf(month), 1)))}><ChevronRight className="size-4 rtl:rotate-180" aria-hidden /></Button>
    </div>
  );
}

/** Main categories with their sub-categories as select options. `keep`: one that was switched off but is still in use here. */
export function CategoryOptions({ categories, keep, all }: { categories: ExpenseCategoryRecord[]; keep?: string | undefined; all?: boolean }) {
  const t = useTranslations('expenses');
  const shown = categories.filter((c) => all || c.active || c.id === keep);
  return shown
    .filter((c) => !c.parentId)
    .map((main) => (
      <optgroup key={main.id} label={main.name}>
        <option value={main.id}>{all ? t('allOf', { name: main.name }) : t('generalOf', { name: main.name })}</option>
        {shown.filter((c) => c.parentId === main.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </optgroup>
    ));
}
