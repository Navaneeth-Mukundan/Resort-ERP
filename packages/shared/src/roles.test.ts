import { describe, expect, it } from 'vitest';
import { PERMISSIONS, isPermission } from './permissions';
import { ROLES, ROLE_PERMISSIONS, permissionsForRoles, roleHasPermission } from './roles';
import { listQuerySchema } from './api';

describe('permissions and roles', () => {
  it('uses unique resource.action keys', () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
    for (const p of PERMISSIONS) expect(p).toMatch(/^[a-zA-Z]+(\.[a-zA-Z]+)+$/);
  });

  it('only grants keys that exist', () => {
    for (const role of ROLES) for (const p of ROLE_PERMISSIONS[role]) expect(isPermission(p)).toBe(true);
  });

  it('gives owners everything and keeps org management to owners', () => {
    expect(ROLE_PERMISSIONS.owner).toHaveLength(PERMISSIONS.length);
    for (const p of ['org.manage', 'expenses.override'] as const) expect(ROLES.filter((r) => roleHasPermission(r, p))).toEqual(['owner']);
  });

  it('keeps money, payroll and refunds away from front office and viewers', () => {
    for (const role of ['front-office', 'viewer', 'housekeeping'] as const) {
      expect(roleHasPermission(role, 'payments.refund')).toBe(false);
      expect(roleHasPermission(role, 'bookings.checkOutUnpaid')).toBe(false);
      expect(roleHasPermission(role, 'bookings.undoStay')).toBe(false);
      expect(roleHasPermission(role, 'invoices.manage')).toBe(false);
      expect(roleHasPermission(role, 'payroll.run')).toBe(false);
      expect(roleHasPermission(role, 'reports.financial.view')).toBe(false);
    }
    expect(roleHasPermission('front-office', 'bookings.create')).toBe(true);
    expect(roleHasPermission('accountant', 'expenses.approve')).toBe(true);
  });

  it('shows salaries to finance and HR, and staff papers to HR', () => {
    expect(ROLES.filter((r) => roleHasPermission(r, 'payroll.view'))).toEqual(['owner', 'general-manager', 'accountant', 'hr']);
    expect(ROLES.filter((r) => roleHasPermission(r, 'employees.documents.view'))).toEqual(['owner', 'general-manager', 'hr']);
    expect(ROLES.filter((r) => roleHasPermission(r, 'employees.manage'))).toEqual(['owner', 'general-manager', 'hr']);
  });

  it('lets the front desk and managers close the day, nobody else', () => {
    expect(ROLES.filter((r) => roleHasPermission(r, 'nightAudit.run'))).toEqual(['owner', 'general-manager', 'front-office']);
  });

  it('unions several roles', () => {
    const set = permissionsForRoles(['viewer', 'hr']);
    expect(set.has('payroll.run')).toBe(true);
    expect(set.has('bookings.view')).toBe(true);
    expect(set.has('payments.refund')).toBe(false);
  });
});

describe('list query contract', () => {
  it('defaults and caps paging', () => {
    expect(listQuerySchema.parse({})).toMatchObject({ page: 1, pageSize: 25 });
    expect(() => listQuerySchema.parse({ pageSize: '101' })).toThrow();
    expect(() => listQuerySchema.parse({ page: '0' })).toThrow();
  });
});

describe('granting roles', () => {
  it('only lets people hand out what they hold', async () => {
    const { canGrant, highestRole } = await import('./roles');
    expect(canGrant(ROLE_PERMISSIONS['owner'], ROLE_PERMISSIONS['owner'])).toBe(true);
    expect(canGrant(ROLE_PERMISSIONS['general-manager'], ROLE_PERMISSIONS['owner'])).toBe(false);
    expect(canGrant(ROLE_PERMISSIONS['general-manager'], ROLE_PERMISSIONS['front-office'])).toBe(true);
    expect(canGrant(ROLE_PERMISSIONS['front-office'], ROLE_PERMISSIONS['accountant'])).toBe(false);
    expect(highestRole(['viewer', 'accountant'])).toBe('accountant');
  });
});

describe('custom roles', () => {
  it('offers every key once, except those of the owner', async () => {
    const { OWNER_ONLY, PERMISSION_GROUPS, customRoleSchema, groupPermissions } = await import('./roles');
    const offered = (Object.keys(PERMISSION_GROUPS) as (keyof typeof PERMISSION_GROUPS)[]).flatMap(groupPermissions);
    expect([...offered].sort()).toEqual(PERMISSIONS.filter((p) => !OWNER_ONLY.includes(p)).sort());
    expect(customRoleSchema.safeParse({ name: 'Night auditor', permissions: ['bookings.view'] }).success).toBe(true);
    expect(customRoleSchema.safeParse({ name: 'Second owner', permissions: ['org.manage'] }).success).toBe(false);
  });
});

describe('property permissions', () => {
  it('lets everyone view properties but only owners and managers create or edit them', async () => {
    const { ROLES, roleHasPermission } = await import('./roles');
    for (const role of ROLES) expect(roleHasPermission(role, 'properties.view')).toBe(true);
    for (const role of ROLES.filter((r) => r !== 'owner' && r !== 'general-manager')) {
      expect(roleHasPermission(role, 'properties.manage')).toBe(false);
    }
    expect(roleHasPermission('general-manager', 'properties.manage')).toBe(true);
  });
});
