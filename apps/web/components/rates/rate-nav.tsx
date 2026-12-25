'use client';

import { useTranslations } from 'next-intl';
import { SectionNav } from '@/components/units/section-nav';
import { propertyPath } from '@/lib/shell/paths';

export function RateNav({ slug }: { slug: string }) {
  const t = useTranslations('rates.tabs');
  return (
    <SectionNav
      label={t('label')}
      items={[
        { href: propertyPath(slug, 'rates'), label: t('plans') },
        { href: propertyPath(slug, 'rates/calendar'), label: t('calendar') },
      ]}
    />
  );
}
