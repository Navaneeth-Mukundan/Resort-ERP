'use client';

import { useShellProperties } from '@/lib/shell/use-shell-properties';

/** The property the URL points at. The route guard has already made sure it exists and is active. */
export function useCurrentProperty() {
  const { current } = useShellProperties();
  return current;
}
