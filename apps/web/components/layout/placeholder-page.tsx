import { getTranslations } from 'next-intl/server';
import { Hammer } from 'lucide-react';
import { EmptyState } from '@/components/kit/empty-state';
import { PageHeader } from '@/components/kit/page-header';
import { Card } from '@/components/ui/card';
import { findNavItem } from '@/lib/shell/nav';
import type { NavSlug } from '@/lib/shell/nav';

/** Stand-in for every nav destination until its build step replaces it. */
export async function PlaceholderPage({ slug }: { slug: NavSlug }) {
  const t = await getTranslations();
  const item = findNavItem(slug);
  const page = t(`nav.items.${slug}`);
  return (
    <>
      <PageHeader title={page} description={t('pages.placeholderBody', { step: item?.step ?? 0 })} />
      <Card>
        <EmptyState icon={Hammer} title={t('pages.placeholderTitle', { page })} />
      </Card>
    </>
  );
}
