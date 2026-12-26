import type { Permission } from '@resort/shared';

export interface Grant {
  /** `null` = every property of the organization. */
  propertyId: string | null;
  /** What the role of this membership allows, system role or custom one. */
  permissions: readonly Permission[];
}

export interface AuthContext {
  userId: string;
  orgId: string;
  grants: Grant[];
}

export interface Access {
  allowed: boolean;
  /** Properties the permission applies to. `null` = all of them (an org-wide grant). */
  propertyIds: string[] | null;
}

/**
 * Decide whether the caller holds `permission`, optionally for one property.
 * A grant with `propertyId: null` covers the whole organization; any other grant covers only its property.
 */
export function resolveAccess(auth: AuthContext, permission: Permission, propertyId?: string): Access {
  const granting = auth.grants.filter((g) => g.permissions.includes(permission));
  if (granting.some((g) => g.propertyId === null)) return { allowed: true, propertyIds: null };
  const properties = [...new Set(granting.map((g) => g.propertyId as string))];
  if (propertyId !== undefined) {
    return properties.includes(propertyId)
      ? { allowed: true, propertyIds: properties }
      : { allowed: false, propertyIds: [] };
  }
  return { allowed: properties.length > 0, propertyIds: properties };
}

export function hasPermission(auth: AuthContext, permission: Permission, propertyId?: string): boolean {
  return resolveAccess(auth, permission, propertyId).allowed;
}
