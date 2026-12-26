'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronRight } from 'lucide-react';
import { findNavItem } from '@/lib/shell/nav';
import { PROPERTIES_PATH, parsePath, propertyPath } from '@/lib/shell/paths';
import { findPropertyBySlug } from '@/lib/shell/properties';
import { useShellProperties } from '@/lib/shell/use-shell-properties';

interface Crumb {
  label: string;
  href?: string;
}

/** Properties › Property › Page, derived from the URL. */
export function Breadcrumbs() {
  const t = useTranslations();
  const pathname = usePathname();
  const parsed = parsePath(pathname);
  const { all } = useShellProperties();

  const crumbs: Crumb[] = [];
  if (parsed.kind === 'property') {
    crumbs.push({ label: t('breadcrumbs.properties'), href: PROPERTIES_PATH });
    const property = findPropertyBySlug(all, parsed.propertyId);
    crumbs.push({ label: property?.name ?? parsed.propertyId, href: propertyPath(parsed.propertyId, 'dashboard') });
    const item = findNavItem(parsed.slug);
    if (item) crumbs.push({ label: t(`nav.items.${item.slug}`), href: propertyPath(parsed.propertyId, item.slug) });
    const section = parsed.slug === 'settings' ? `settings.sections.${pathname.split('/')[4] ?? ''}` : '';
    if (section && t.has(section as 'settings.sections.details')) crumbs.push({ label: t(section as 'settings.sections.details') });
    if (pathname.endsWith('/front-desk/night-audit')) crumbs.push({ label: t('breadcrumbs.nightAudit') });
  } else if (parsed.kind === 'properties') {
    crumbs.push({ label: t('breadcrumbs.properties') });
  } else if (parsed.kind === 'org') {
    crumbs.push({ label: t('breadcrumbs.organization') });
  }
  if (crumbs.length === 0) return null;

  return (
    <nav aria-label={t('breadcrumbs.label')} className="mb-3 print:hidden">
      <ol className="flex flex-wrap items-center gap-1.5 text-small text-muted">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={`${c.label}-${i}`} className="flex items-center gap-1.5">
              {c.href && !last ? (
                <Link href={c.href} className="rounded-xs hover:text-ink">
                  {c.label}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className={last ? 'text-ink' : undefined}>
                  {c.label}
                </span>
              )}
              {!last ? <ChevronRight className="size-3.5 text-faint rtl:rotate-180" aria-hidden /> : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
