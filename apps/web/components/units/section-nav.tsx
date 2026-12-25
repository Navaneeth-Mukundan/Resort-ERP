'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

export interface SectionNavItem {
  href: string;
  label: string;
}

/** Pill links between the sub-pages of one section (Units / Unit types, Rate plans / Rate calendar). */
export function SectionNav({ items, label }: { items: SectionNavItem[]; label: string }) {
  const pathname = usePathname();
  // The most specific link that matches wins, so /rates does not stay lit on /rates/calendar.
  const active = [...items].sort((a, b) => b.href.length - a.href.length).find((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))?.href;
  return (
    <nav aria-label={label} className="mb-6">
      <ul className="inline-flex items-center gap-1 rounded-full bg-surface-2 p-1">
        {items.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={item.href === active ? 'page' : undefined}
              className={cn(
                'block rounded-full px-4 py-1.5 text-small transition-colors duration-fast ease-standard',
                item.href === active ? 'bg-ink text-bg' : 'text-muted hover:text-ink',
              )}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
