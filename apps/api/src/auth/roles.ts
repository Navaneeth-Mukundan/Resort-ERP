import { Types } from 'mongoose';
import { ROLE_PERMISSIONS, isPermission, isRole } from '@resort/shared';
import type { Permission, RoleRef } from '@resort/shared';
import { RoleModel } from '../modules/identity/models';
import { runAsSystem } from '../tenancy/context';

export interface ResolvedRole {
  /** Null for a system role. */
  name: string | null;
  permissions: readonly Permission[];
}

/** What each role allows. A custom role that is gone allows nothing. Safe outside a request: the organization is given. */
export async function loadRoles(orgId: string, refs: readonly RoleRef[]): Promise<Map<RoleRef, ResolvedRole>> {
  const custom = [...new Set(refs.filter((r) => !isRole(r)))];
  const rows = custom.length ? await runAsSystem(() => RoleModel.find({ orgId: new Types.ObjectId(orgId), _id: { $in: custom.map((id) => new Types.ObjectId(id)) } }).lean()) : [];
  const byId = new Map(rows.map((r) => [String(r._id), r]));
  return new Map(
    refs.map((ref): [RoleRef, ResolvedRole] => {
      if (isRole(ref)) return [ref, { name: null, permissions: ROLE_PERMISSIONS[ref] }];
      const row = byId.get(ref);
      return [ref, { name: row?.name ?? '', permissions: (row?.permissions ?? []).filter(isPermission) }];
    }),
  );
}

/** One role to hand out, or null when it does not exist (any more). */
export async function findRole(orgId: string, ref: RoleRef): Promise<ResolvedRole | null> {
  const role = (await loadRoles(orgId, [ref])).get(ref)!;
  return role.name === '' ? null : role;
}
