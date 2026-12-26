'use client';

import type { ComponentProps } from 'react';
import { ROLES, ROLE_PERMISSIONS, canGrant } from '@resort/shared';
import type { RoleRef } from '@resort/shared';
import { Select } from '@/components/ui/input';
import { useRoles } from '@/lib/api/hooks/team';
import { useSession } from '@/lib/auth/session';
import { useRoleName } from '@/lib/use-role-name';

interface RoleSelectProps extends Omit<ComponentProps<typeof Select>, 'value' | 'onChange'> {
  value: RoleRef;
  onChange: (role: RoleRef) => void;
  /** Offer the owner role to people who may give it. Left out, owners are made in Settings only. */
  owner?: boolean;
}

/** The roles the signed-in person may hand out: never more access than they have. The API checks it again. */
export function RoleSelect({ value, onChange, owner = false, ...props }: RoleSelectProps) {
  const { session, can } = useSession();
  const roleName = useRoleName();
  const all = useRoles(can('users.view')).data ?? ROLES.map((id) => ({ id, name: null, permissions: [...ROLE_PERMISSIONS[id]] }));
  const offered = all.filter((r) => r.id === value || (canGrant(session?.permissions ?? [], r.permissions) && (owner || r.id !== 'owner')));
  return (
    <Select {...props} value={value} onChange={(e) => onChange(e.target.value)}>
      {offered.map((r) => <option key={r.id} value={r.id}>{roleName(r.id, r.name)}</option>)}
    </Select>
  );
}
