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
    expect(roleHasPermission('general-manager', 'org.manage')).toBe(false);
  });

  it('keeps money, payroll and refunds away from front office and viewers', () => {
    for (const role of ['front-office', 'viewer', 'housekeeping'] as const) {
      expect(roleHasPermission(role, 'payments.refund')).toBe(false);
      expect(roleHasPermission(role, 'payroll.run')).toBe(false);
      expect(roleHasPermission(role, 'reports.financial.view')).toBe(false);
    }
    expect(roleHasPermission('front-office', 'bookings.create')).toBe(true);
    expect(roleHasPermission('accountant', 'expenses.approve')).toBe(true);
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
