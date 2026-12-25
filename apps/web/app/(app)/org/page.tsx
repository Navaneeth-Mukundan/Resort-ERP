import { getTranslations } from 'next-intl/server';
import { Building } from 'lucide-react';
import { EmptyState } from '@/components/kit/empty-state';
import { PageHeader } from '@/components/kit/page-header';
import { Card } from '@/components/ui/card';

export default async function OrganizationPage() {
  const t = await getTranslations('pages');
  return (
    <>
      <PageHeader title={t('orgTitle')} description={t('orgDescription')} />
      <Card>
        <EmptyState icon={Building} title={t('placeholderTitle', { page: t('orgTitle') })} />
      </Card>
    </>
  );
}
