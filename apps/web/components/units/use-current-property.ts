'use client';

import { ALL_OPTIONS } from '@resort/shared';
import type { PropertyOptions } from '@resort/shared';
import { useProperty } from '@/lib/api/hooks/properties';
import { useShellProperties } from '@/lib/shell/use-shell-properties';

/** The property the URL points at. The route guard has already made sure it exists and is active. */
export function useCurrentProperty() {
  const { current } = useShellProperties();
  return current;
}

/** What the settings of this property offer on new bookings, payments and rate plans. Everything until they are loaded. */
export function useOffered(): PropertyOptions {
  return useProperty(useCurrentProperty()?.id).data?.options ?? ALL_OPTIONS;
}
