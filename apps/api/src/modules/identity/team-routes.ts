import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { BASE_PERMISSION, PERMISSIONS, ROLES, ROLE_PERMISSIONS, canGrant, changeRoleSchema, customRoleSchema } from '@resort/shared';
import type { InviteRecord, MemberRecord, Permission, RoleRecord } from '@resort/shared';
import type { AuthContext } from '../../auth/access';
import { findRole, loadRoles } from '../../auth/roles';
import { ok } from '../../core/envelope';
import { conflict, forbidden, invalid, notFound } from '../../core/errors';
import { requireOrgContext, runAsSystem } from '../../tenancy/context';
import { diffChanges, writeAudit } from '../audit/service';
import { toInviteRecord } from '../auth/invite-routes';
import { isDuplicateKey } from '../bookings/service';
import { signFileUrl } from '../files/signing';
import { Invite, Membership, Property, RoleModel, User } from './models';
import type { MembershipDoc, RoleDoc } from './models';

type Row<T> = T & { _id: Types.ObjectId };
type P = { Params: { propertyId: string } };
type PM = { Params: { propertyId: string; membershipId: string } };

const oid = (id: string, what: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) throw notFound(what);
  return new Types.ObjectId(id);
};

/** Who works at a property and as what, and the roles an owner made. */
export function teamRoutes(app: FastifyInstance): void {
  // ---- Roles -------------------------------------------------------------------------------------------------------

  const usesOf = async (role: string): Promise<number> => (await Membership.countDocuments({ role })) + (await Invite.countDocuments({ role, status: 'pending', expiresAt: { $gt: new Date() } }));
  const roleRecord = async (r: Row<RoleDoc>): Promise<RoleRecord> => ({ id: String(r._id), name: r.name, permissions: r.permissions, uses: await usesOf(String(r._id)) });
  const loadRole = async (id: string): Promise<Row<RoleDoc>> => {
    const row = await RoleModel.findOne({ _id: oid(id, 'Role') }).lean<Row<RoleDoc>>();
    if (!row) throw notFound('Role');
    return row;
  };
  /** Roles count for the whole organization, so an owner of one property cannot change them. */
  const wholeOrg = () => {
    if (requireOrgContext().allowedPropertyIds) throw forbidden('Only an owner of the whole organization can change roles');
  };
  /** In the order of the list, without repeats, and with the key everybody needs. */
  const clean = (keys: readonly Permission[]): Permission[] => PERMISSIONS.filter((p) => p === BASE_PERMISSION || keys.includes(p));
  const nameTaken = (e: unknown): never => {
    throw isDuplicateKey(e) ? invalid({ name: 'Another role has this name' }) : e;
  };

  app.get('/api/v1/roles', { config: { permission: 'users.view' } }, async () => {
    const custom = await RoleModel.find({}).sort({ name: 1 }).lean<Row<RoleDoc>[]>();
    const system = await Promise.all(ROLES.map(async (id): Promise<RoleRecord> => ({ id, name: null, permissions: [...ROLE_PERMISSIONS[id]], uses: await usesOf(id) })));
    return ok([...system, ...(await Promise.all(custom.map(roleRecord)))]);
  });

  app.post('/api/v1/roles', { config: { permission: 'org.manage' } }, async (request, reply) => {
    wholeOrg();
    const body = customRoleSchema.parse(request.body);
    const doc = await RoleModel.create({ name: body.name, permissions: clean(body.permissions) }).catch(nameTaken);
    await writeAudit({ action: 'role.create', entity: 'role', entityId: String(doc._id), changes: [{ field: 'name', from: null, to: doc.name }, { field: 'permissions', from: null, to: doc.permissions }] });
    return reply.status(201).send(ok(await roleRecord(doc.toObject() as Row<RoleDoc>)));
  });

  app.put<{ Params: { id: string } }>('/api/v1/roles/:id', { config: { permission: 'org.manage' } }, async (request) => {
    wholeOrg();
    const before = await loadRole(request.params.id);
    const body = customRoleSchema.parse(request.body);
    const set = { name: body.name, permissions: clean(body.permissions) };
    await RoleModel.updateOne({ _id: before._id }, { $set: set }).catch(nameTaken);
    await writeAudit({ action: 'role.update', entity: 'role', entityId: String(before._id), changes: diffChanges({ name: before.name, permissions: before.permissions }, set) });
    return ok(await roleRecord({ ...before, ...set }));
  });

  app.delete<{ Params: { id: string } }>('/api/v1/roles/:id', { config: { permission: 'org.manage' } }, async (request) => {
    wholeOrg();
    const role = await loadRole(request.params.id);
    if ((await usesOf(String(role._id))) > 0) throw conflict('People or open invitations still have this role. Give them another one first.');
    await RoleModel.deleteOne({ _id: role._id });
    await writeAudit({ action: 'role.delete', entity: 'role', entityId: String(role._id), changes: [{ field: 'name', from: role.name, to: null }] });
    return ok({ deleted: true });
  });

  // ---- Members -----------------------------------------------------------------------------------------------------

  /** What the caller holds where a membership counts: everywhere for an org-wide one. */
  const heldFor = (auth: AuthContext, propertyId: Types.ObjectId | null): Permission[] =>
    auth.grants.filter((g) => g.propertyId === null || (propertyId && g.propertyId === String(propertyId))).flatMap((g) => g.permissions);
  /** Nobody changes their own role, or that of someone who may do more than they do. */
  const mayChange = (auth: AuthContext, m: Pick<MembershipDoc, 'userId' | 'propertyId'>, permissions: readonly Permission[]): boolean => {
    const held = heldFor(auth, m.propertyId);
    return String(m.userId) !== auth.userId && held.includes('users.manage') && canGrant(held, permissions);
  };

  app.get<P>('/api/v1/properties/:propertyId/members', { config: { permission: 'users.view' } }, async (request) => {
    const auth = request.auth!;
    const propertyId = oid(request.params.propertyId, 'Property');
    if (!(await Property.exists({ _id: propertyId }))) throw notFound('Property');
    const where = { propertyId: { $in: [null, propertyId] } };
    const [members, invites] = await Promise.all([
      Membership.find(where).lean<Row<MembershipDoc>[]>(),
      Invite.find({ ...where, status: 'pending', expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 }).lean(),
    ]);
    const roles = await loadRoles(auth.orgId, [...members, ...invites].map((m) => m.role));
    const users = await User.find({ _id: { $in: members.map((m) => m.userId) }, status: 'active' }).select('name email avatarFileId lastLoginAt').lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));
    const data = members.flatMap((m): MemberRecord[] => {
      const u = byId.get(String(m.userId));
      if (!u) return [];
      const role = roles.get(m.role)!;
      return [
        {
          id: String(m._id),
          userId: String(u._id),
          name: u.name,
          email: u.email,
          avatarUrl: u.avatarFileId ? signFileUrl(app, String(u.avatarFileId)).url : null,
          role: m.role,
          roleName: role.name,
          propertyId: m.propertyId ? String(m.propertyId) : null,
          lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
          isYou: String(u._id) === auth.userId,
          editable: mayChange(auth, m, role.permissions),
        },
      ];
    });
    const open: InviteRecord[] = invites.map((i) => toInviteRecord(i as unknown as Record<string, unknown>, roles.get(i.role)!.name));
    return ok({ members: data.sort((a, b) => a.name.localeCompare(b.name)), invites: open });
  });

  async function loadMember(auth: AuthContext, params: PM['Params']): Promise<Row<MembershipDoc>> {
    const row = await Membership.findOne({ _id: oid(params.membershipId, 'Member'), propertyId: { $in: [null, oid(params.propertyId, 'Property')] } }).lean<Row<MembershipDoc>>();
    if (!row) throw notFound('Member');
    const role = (await loadRoles(auth.orgId, [row.role])).get(row.role)!;
    if (!mayChange(auth, row, role.permissions)) throw forbidden(String(row.userId) === auth.userId ? 'You cannot change your own role' : 'You cannot change someone who has more access than you');
    return row;
  }
  /** Two owners who take each other out at the same moment would leave nobody: then both changes are undone. */
  async function keepAnOwner(row: Row<MembershipDoc>, undo: () => Promise<unknown>): Promise<void> {
    if (row.role !== 'owner' || row.propertyId !== null || (await Membership.exists({ role: 'owner', propertyId: null }))) return;
    await undo();
    throw conflict('The organization needs at least one owner');
  }
  const auditMember = (row: Row<MembershipDoc>, action: string, from: string | null, to: string | null) =>
    writeAudit({ action: `member.${action}`, entity: 'user', entityId: String(row.userId), propertyId: row.propertyId ? String(row.propertyId) : null, changes: [{ field: 'role', from, to }] });

  app.patch<PM>('/api/v1/properties/:propertyId/members/:membershipId', { config: { permission: 'users.manage' } }, async (request) => {
    const auth = request.auth!;
    const row = await loadMember(auth, request.params);
    const body = changeRoleSchema.parse(request.body);
    const role = await findRole(auth.orgId, body.role);
    if (!role) throw invalid({ role: 'Choose a role' });
    if (!canGrant(heldFor(auth, row.propertyId), role.permissions)) throw forbidden('You cannot grant a role with more access than your own');
    const set = (to: string) =>
      Membership.updateOne({ _id: row._id }, { $set: { role: to } }).catch((e: unknown) => {
        throw isDuplicateKey(e) ? conflict('This person already has that role') : e;
      });
    await set(body.role);
    if (body.role !== 'owner') await keepAnOwner(row, () => set(row.role));
    await auditMember(row, 'role', row.role, role.name ?? body.role);
    return ok({ changed: true });
  });

  app.delete<PM>('/api/v1/properties/:propertyId/members/:membershipId', { config: { permission: 'users.manage' } }, async (request) => {
    const row = await loadMember(request.auth!, request.params);
    await Membership.deleteOne({ _id: row._id });
    await keepAnOwner(row, () => runAsSystem(() => Membership.create({ _id: row._id, orgId: row.orgId, userId: row.userId, propertyId: row.propertyId, role: row.role })));
    await auditMember(row, 'remove', row.role, null);
    return ok({ removed: true });
  });
}
