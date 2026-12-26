'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Pencil, Plus } from 'lucide-react';
import { budgetFor } from '@resort/shared';
import type { ExpenseCategoryRecord } from '@resort/shared';
import { CategoryDialog } from '@/components/expenses/budget-tab';
import { LoadError } from '@/components/expenses/parts';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useExpenseCategories } from '@/lib/api/hooks/expenses';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useSession } from '@/lib/auth/session';
import { cn } from '@/lib/utils';

/** The categories of the property with this month's budget. The budget tab of Expenses shows them against the spending. */
export function ExpenseCategorySettings() {
  const t = useTranslations('settings.expenseCategories');
  const propertyId = useCurrentProperty()?.id ?? '';
  const month = useToday().slice(0, 7);
  const canEdit = useSession().can('expenses.approve');
  const categories = useExpenseCategories(propertyId);
  const [editing, setEditing] = useState<ExpenseCategoryRecord | 'new' | null>(null);

  const row = (c: ExpenseCategoryRecord, child: boolean) => {
    const budget = budgetFor(c.budgets, month);
    return (
      <li key={c.id} className={cn('flex items-center gap-3 py-2', child ? 'ps-6' : 'border-t border-default first:border-0')}>
        <span className={cn('min-w-0 flex-1', child ? 'text-body text-muted' : 'text-body-strong text-ink')}>
          {c.name}
          {c.active ? null : <Badge className="ms-2">{t('off')}</Badge>}
        </span>
        {budget === null ? <span className="text-small text-faint">{t('noBudget')}</span> : <MoneyText fils={budget} className="text-small text-muted" />}
        {canEdit ? <Button variant="ghost" size="icon" aria-label={t('edit', { name: c.name })} onClick={() => setEditing(c)}><Pencil className="size-4" aria-hidden /></Button> : null}
      </li>
    );
  };
  const rows = categories.data ?? [];
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} actions={canEdit ? <Button onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden />{t('add')}</Button> : null} />
      {categories.isError ? <LoadError onRetry={() => void categories.refetch()} /> : !categories.data ? <Skeleton className="h-96 w-full rounded-card" /> : (
        <Card>
          <ul>{rows.filter((c) => !c.parentId).flatMap((c) => [row(c, false), ...rows.filter((x) => x.parentId === c.id).map((x) => row(x, true))])}</ul>
        </Card>
      )}
      {editing ? <CategoryDialog propertyId={propertyId} month={month} categories={rows} {...(editing === 'new' ? {} : { category: editing })} onClose={() => setEditing(null)} /> : null}
    </>
  );
}
