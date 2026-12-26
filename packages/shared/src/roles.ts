import { z } from 'zod';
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

/** Keys no other role holds, custom ones included. */
export const OWNER_ONLY: readonly Permission[] = ['org.manage', 'expenses.override'];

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
 * Whether someone holding `held` may hand out a role with these permissions: they may only grant what they hold
 * themselves, so a manager can never create an owner.
 */
export function canGrant(held: Iterable<Permission>, wanted: readonly Permission[]): boolean {
  const mine = new Set(held);
  return wanted.every((p) => mine.has(p));
}

/** What a membership or invitation refers to: a system role, or the id of a custom one. */
export const roleRefSchema = z.union([z.enum(ROLES), z.string().regex(/^[0-9a-f]{24}$/)]);
export type RoleRef = string;

/** Permission keys a custom role may hold, in the groups the role editor shows. */
export const PERMISSION_GROUPS = {
  bookings: ['bookings', 'nightAudit', 'guests'],
  units: ['properties', 'units', 'rates', 'housekeeping'],
  money: ['payments', 'invoices', 'expenses'],
  people: ['employees', 'payroll', 'users'],
  insight: ['reports', 'audit', 'files', 'settings'],
} as const;
export type PermissionGroup = keyof typeof PERMISSION_GROUPS;
export const groupPermissions = (group: PermissionGroup): Permission[] =>
  PERMISSIONS.filter((p) => !OWNER_ONLY.includes(p) && (PERMISSION_GROUPS[group] as readonly string[]).includes(p.split('.')[0]!));

/** Nobody can open a property without this key, so every custom role has it. */
export const BASE_PERMISSION: Permission = 'properties.view';

export const customRoleSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    permissions: z
      .array(z.enum(PERMISSIONS))
      .max(PERMISSIONS.length)
      .refine((all) => !all.some((p) => OWNER_ONLY.includes(p)), 'These permissions belong to the owner'),
  })
  .strict();
export type CustomRoleInput = z.input<typeof customRoleSchema>;

export interface RoleRecord {
  /** The key of a system role, or the id of a custom one. */
  id: RoleRef;
  /** Null for a system role: the web translates those. */
  name: string | null;
  permissions: Permission[];
  /** People and open invitations that use it. */
  uses: number;
}

export interface MemberRecord {
  /** The membership: one role of one person. */
  id: string;
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: RoleRef;
  roleName: string | null;
  /** Null: at every property of the organization. */
  propertyId: string | null;
  lastLoginAt: string | null;
  isYou: boolean;
  /** Whether the caller may change or remove it. */
  editable: boolean;
}
export const changeRoleSchema = z.object({ role: roleRefSchema }).strict();
