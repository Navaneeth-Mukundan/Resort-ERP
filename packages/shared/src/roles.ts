import { PERMISSIONS } from './permissions';
import type { Permission } from './permissions';

export const ROLES = [
  'owner',
  'general-manager',
  'front-office',
  'accountant',
  'hr',
  'housekeeping',
  'viewer',
] as const;
export type Role = (typeof ROLES)[number];

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

const view = (...keys: Permission[]) => keys;

const viewerKeys = view(
  'properties.view',
  'bookings.view',
  'guests.view',
  'units.view',
  'rates.view',
  'housekeeping.view',
  'reports.operational.view',
);

/** Keys no other system role holds. */
const OWNER_ONLY: readonly Permission[] = ['org.manage', 'expenses.override'];

/** Permission set of every system role. Owner gets everything, including keys added later. */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  'general-manager': PERMISSIONS.filter((p) => !OWNER_ONLY.includes(p)),
  'front-office': [
    ...viewerKeys,
    'bookings.create',
    'bookings.update',
    'bookings.cancel',
    'nightAudit.run',
    'guests.manage',
    'guests.idDocuments.view',
    'payments.view',
    'payments.record',
    'invoices.view',
    'invoices.issue',
    // They hand in expenses and see their own; the rest needs expenses.view.
    'expenses.create',
    'files.view',
    'files.upload',
  ],
  accountant: [
    ...viewerKeys,
    'payments.view',
    'payments.record',
    'payments.refund',
    'invoices.view',
    'invoices.issue',
    'invoices.manage',
    'expenses.view',
    'expenses.create',
    'expenses.approve',
    'employees.view',
    'payroll.view',
    'reports.financial.view',
    'files.view',
    'files.upload',
  ],
  hr: [
    'properties.view',
    'employees.view',
    'employees.manage',
    'employees.documents.view',
    'payroll.view',
    'payroll.run',
    'expenses.view',
    'users.view',
    'files.view',
    'files.upload',
  ],
  housekeeping: ['properties.view', 'units.view', 'housekeeping.view', 'housekeeping.manage', 'bookings.view', 'expenses.create'],
  viewer: viewerKeys,
};

/** True when `role` includes `permission`. */
export function roleHasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** Union of the permissions of several roles. */
export function permissionsForRoles(roles: readonly Role[]): Set<Permission> {
  return new Set(roles.flatMap((r) => ROLE_PERMISSIONS[r]));
}

/** Display order: the first match wins when someone holds several roles. */
export const ROLE_RANK: readonly Role[] = ROLES;

export function highestRole(roles: readonly Role[]): Role {
  return ROLE_RANK.find((r) => roles.includes(r)) ?? 'viewer';
}

/**
 * Whether someone holding `held` may hand out `role`: they may only grant what they hold themselves,
 * so a manager can never create an owner.
 */
export function canGrantRole(held: readonly Role[], role: Role): boolean {
  const mine = permissionsForRoles(held);
  return ROLE_PERMISSIONS[role].every((p) => mine.has(p));
}
