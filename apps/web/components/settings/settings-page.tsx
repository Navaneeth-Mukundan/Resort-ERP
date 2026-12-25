'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronRight, Percent } from 'lucide-react';
import { PageHeader } from '@/components/kit/page-header';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Card } from '@/components/ui/card';
import { propertyPath } from '@/lib/shell/paths';

/** Settings home: one card per section that exists. More sections arrive with their build steps. */
export function SettingsPage() {
  const t = useTranslations('settings');
  const property = useCurrentProperty();
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <ul className="grid gap-4 sm:grid-cols-2">
        <li>
          <Link href={propertyPath(property?.slug ?? '', 'settings/taxes')} className="group block">
            <Card className="flex items-center gap-4 transition-colors duration-fast ease-standard group-hover:bg-surface-2">
              <span className="grid size-10 place-items-center rounded-full bg-surface-2 text-ink"><Percent className="size-5" aria-hidden /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-body-strong text-ink">{t('taxes.title')}</span>
                <span className="block text-small text-muted">{t('taxes.cardText')}</span>
              </span>
              <ChevronRight className="size-4 text-muted rtl:rotate-180" aria-hidden />
            </Card>
          </Link>
        </li>
      </ul>
    </>
  );
}
