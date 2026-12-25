'use client';

import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { useShellProperties } from '@/lib/shell/use-shell-properties';

/** A property URL only opens for an active property the signed-in user has access to. */
export function PropertyGuard({ children }: { children: ReactNode }) {
  const { current } = useShellProperties();
  if (!current || current.status !== 'active') notFound();
  return children;
}
