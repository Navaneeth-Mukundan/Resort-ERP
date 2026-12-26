'use client';

import { useTranslations } from 'next-intl';
import type { Role, RoleRef } from '@resort/shared';

/** System roles are translated; a custom role has the name its owner gave it. */
export function useRoleName(): (role: RoleRef, name: string | null) => string {
  const t = useTranslations('roles');
  return (role, name) => name ?? t(role as Role);
}
