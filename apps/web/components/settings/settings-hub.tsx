'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound, useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { Card } from '@/components/ui/card';
import { useSession } from '@/lib/auth/session';
import { propertyPath } from '@/lib/shell/paths';
import { cn } from '@/lib/utils';
import { SECTIONS, SECTION_GROUPS } from './sections';

/** Without a section in the address the first one the person may see is open (only the list on a phone). */
function useOpenSection() {
  const { section: path } = useParams<{ section?: string }>();
  const { can } = useSession();
  const visible = SECTIONS.filter((s) => s.allowed(can));
  return { visible, path, open: path ? SECTIONS.find((s) => s.path === path) : visible[0] };
}

/** The list of sections at the start, the open one beside it. A phone shows one of the two at a time. */
export function SettingsLayout({ children }: { children: ReactNode }) {
  const t = useTranslations('settings');
  const { propertyId: slug } = useParams<{ propertyId: string }>();
  const { visible, path, open } = useOpenSection();
  const home = propertyPath(slug, 'settings');
  return (
    <>
      {path ? (
        <Link href={home} className="mb-4 inline-flex items-center gap-1 rounded-xs text-body-strong text-muted hover:text-ink lg:hidden">
          <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
          {t('back')}
        </Link>
      ) : (
        <PageHeader title={t('title')} description={t('description')} className="lg:hidden" />
      )}
      <div className="lg:flex lg:items-start lg:gap-gutter">
        <nav aria-label={t('title')} className={cn('shrink-0 lg:block lg:w-64', path && 'hidden')}>
          <Card className="space-y-5">
            {SECTION_GROUPS.map((group) => {
              const items = visible.filter((s) => s.group === group);
              return items.length === 0 ? null : (
                <div key={group}>
                  <h2 className="mb-1 px-3 text-caption text-muted">{t(`groups.${group}`)}</h2>
                  <ul className="space-y-0.5">
                    {items.map(({ path: p, icon: Icon }) => (
                      <li key={p}>
                        <Link
                          href={`${home}/${p}`}
                          aria-current={p === path ? 'page' : undefined}
                          className={cn('flex items-center gap-3 rounded-full px-3 py-2 text-body-strong transition-colors duration-fast ease-standard', p === open?.path ? 'text-muted lg:bg-ink lg:text-bg' : 'text-muted hover:bg-surface-2 hover:text-ink')}
                        >
                          <Icon className="size-4 shrink-0" aria-hidden />
                          <span className="min-w-0 flex-1 truncate">{t(`sections.${p}`)}</span>
                          <ChevronRight className="size-4 text-faint rtl:rotate-180 lg:hidden" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </Card>
        </nav>
        <div className={cn('min-w-0 flex-1 lg:block', !path && 'hidden')}>{children}</div>
      </div>
    </>
  );
}

export function SettingsSection() {
  const { visible, open } = useOpenSection();
  if (!open) notFound();
  if (!visible.includes(open)) return <ErrorState variant="forbidden" />;
  return <open.Component />;
}
