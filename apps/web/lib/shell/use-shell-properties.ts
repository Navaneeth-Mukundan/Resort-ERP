'use client';

import { useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { useSession } from '@/lib/auth/session';
import { currentPropertySlug } from './paths';
import { findPropertyBySlug, openProperties } from './properties';

/** The signed-in user's properties and the one the URL points at (undefined on picker and organization pages). */
export function useShellProperties() {
  const { session } = useSession();
  const pathname = usePathname();
  return useMemo(() => {
    const all = session?.properties ?? [];
    const open = openProperties(all);
    const slug = currentPropertySlug(pathname, undefined);
    const current = findPropertyBySlug(all, slug);
    // Links on pages without a property in the URL (organization, picker) use the first open property.
    const fallback = current ?? open[0];
    return { all, open, current, fallbackSlug: fallback?.slug };
  }, [session, pathname]);
}
