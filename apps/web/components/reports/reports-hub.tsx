'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Banknote, BedDouble, ChevronRight, ClipboardCheck, ConciergeBell, ContactRound, Globe2, HandCoins, Landmark, PieChart, Scale, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { REPORTS, REPORT_GROUPS, REPORT_IDS } from '@resort/shared';
import type { ReportId } from '@resort/shared';
import { EmptyState } from '@/components/kit/empty-state';
import { PageHeader } from '@/components/kit/page-header';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { useSession } from '@/lib/auth/session';
import { propertyPath } from '@/lib/shell/paths';

const ICONS: Record<ReportId, LucideIcon> = {
  occupancy: BedDouble, 'front-desk': ConciergeBell, guests: Globe2, 'guest-registration': ClipboardCheck, 'profit-loss': Scale, revenue: PieChart, tax: Landmark, payments: Banknote, outstanding: HandCoins, expenses: Wallet, staff: ContactRound,
};

/** Every report the person may open, by subject. The ones they may not are left out. */
export function ReportsHub() {
  const t = useTranslations('reports');
  const { can } = useSession();
  const slug = useCurrentProperty()?.slug ?? '';
  const groups = REPORT_GROUPS.map((group) => ({ group, ids: REPORT_IDS.filter((id) => REPORTS[id].group === group && can(REPORTS[id].permission)) })).filter((g) => g.ids.length > 0);
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {groups.length === 0 ? <EmptyState icon={PieChart} title={t('none')} /> : null}
      <div className="space-y-10">
        {groups.map(({ group, ids }) => (
          <section key={group} aria-labelledby={`reports-${group}`}>
            <h2 id={`reports-${group}`} className="mb-4 text-h1 text-ink">{t(`groups.${group}`)}</h2>
            <ul className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-3">
              {ids.map((id) => {
                const Icon = ICONS[id];
                return (
                  <li key={id}>
                    <Link href={propertyPath(slug, `reports/${id}`)} className="group flex h-full items-start gap-4 rounded-card bg-surface p-card shadow-card transition-colors hover:bg-surface-2">
                      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-surface-2 text-ink group-hover:bg-accent group-hover:text-accent-fg"><Icon className="size-5" aria-hidden /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-body-strong text-ink">{t(`text.titles.${id}`)}</span>
                        <span className="mt-1 block text-small text-muted">{t(`about.${id}`)}</span>
                      </span>
                      <ChevronRight className="mt-1 size-4 shrink-0 text-faint rtl:rotate-180" aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
