import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ChevronRight } from 'lucide-react';
import { Avatar } from '@/components/kit/avatar';
import { PageHeader } from '@/components/kit/page-header';
import { Card } from '@/components/ui/card';
import { propertyPath } from '@/lib/shell/paths';
import { shellProperties } from '@/lib/shell/properties';

export default async function PropertiesPage() {
  const t = await getTranslations('pages');
  return (
    <>
      <PageHeader title={t('propertiesTitle')} description={t('propertiesDescription')} />
      <ul className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-3">
        {shellProperties.map((p) => (
          <li key={p.id}>
            <Link href={propertyPath(p.id, 'dashboard')} className="block rounded-card">
              <Card className="flex items-center gap-4 transition-colors duration-fast hover:bg-surface-2">
                <Avatar name={p.name} size="lg" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-h2 text-ink">{p.name}</p>
                  <p className="text-small text-muted">{p.location}</p>
                </div>
                <ChevronRight className="size-5 text-faint rtl:rotate-180" aria-hidden />
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
