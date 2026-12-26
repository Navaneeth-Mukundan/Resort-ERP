import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { PRODUCT_NAME, canGrant, createInviteSchema } from '@resort/shared';
import type { InviteRecord } from '@resort/shared';
import { findRole, loadRoles } from '../../auth/roles';
import { conflict, forbidden, invalid, notFound, unauthenticated } from '../../core/errors';
import { ok } from '../../core/envelope';
import { parseListQuery, runList } from '../../core/list';
import type { ListConfig } from '../../core/list';
import { requireOrgContext, runAsSystem } from '../../tenancy/context';
import { writeAudit } from '../audit/service';
import { Employee } from '../employees/models';
import { Invite, Membership, Organization, Property, User } from '../identity/models';
import type { InviteDoc } from '../identity/models';
import { inviteMail } from '../mail/templates';
import { newToken, sha256 } from './sessions';

const INVITE_TTL_DAYS = 7;

const listConfig: ListConfig = {
  sortable: ['createdAt', 'email', 'role'],
  filterable: { status: 'string', role: 'string', email: 'string' },
  searchable: ['email'],
  defaultSort: 'createdAt:desc',
};

export function toInviteRecord(row: Record<string, unknown>, roleName: string | null = null): InviteRecord {
  return {
    id: String(row._id),
    email: String(row.email),
    role: String(row.role),
    roleName,
    propertyId: row.propertyId ? String(row.propertyId) : null,
    status: row.status as InviteRecord['status'],
    expiresAt: new Date(row.expiresAt as Date).toISOString(),
    createdAt: new Date(row.createdAt as Date).toISOString(),
  };
}

/** Staff invitations: create, list, revoke. Accepting happens on the public side (auth routes). */
export function inviteRoutes(app: FastifyInstance): void {
  app.post('/api/v1/invites', { config: { permission: 'users.manage' } }, async (request, reply) => {
    const auth = request.auth;
    if (!auth) throw unauthenticated();
    const ctx = requireOrgContext();
    const body = createInviteSchema.parse(request.body);

    // You can only hand out what you hold yourself, and only where you hold it.
    const held = auth.grants
      .filter((g) => g.propertyId === null || g.propertyId === body.propertyId)
      .flatMap((g) => g.permissions);
    const role = await findRole(ctx.orgId, body.role);
    if (!role) throw invalid({ role: 'Choose a role' });
    if (!canGrant(held, role.permissions)) throw forbidden('You cannot grant a role with more access than your own');

    let propertyId: Types.ObjectId | null = null;
    if (body.propertyId) {
      const property = await Property.findById(body.propertyId).lean();
      if (!property) throw invalid({ propertyId: 'Property not found' });
      propertyId = property._id;
    }

    const employee = body.employeeId ? await Employee.findById(body.employeeId).select('userId').lean() : null;
    if (body.employeeId && !employee) throw invalid({ employeeId: 'Employee not found' });
    if (employee?.userId) throw conflict('This employee already has an account');

    const already = await runAsSystem(async () => {
      const user = await User.findOne({ email: body.email }).select('_id').lean();
      return user
        ? Membership.exists({ orgId: new Types.ObjectId(ctx.orgId), userId: user._id, propertyId, role: body.role })
        : null;
    });
    if (already) throw conflict('This person already has that role');

    // A newer invitation replaces any pending one for the same person.
    await Invite.updateMany({ email: body.email, status: 'pending' }, { status: 'revoked' });

    const token = newToken();
    const invite = await Invite.create({
      email: body.email,
      role: body.role,
      propertyId,
      employeeId: employee?._id ?? null,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 24 * 3600 * 1000),
    });
    const [org, inviter] = await runAsSystem(() =>
      Promise.all([Organization.findById(ctx.orgId).lean(), User.findById(auth.userId).lean()]),
    );
    await app.mailer.send(
      inviteMail(body.email, inviter?.locale ?? 'en', {
        inviter: inviter?.name ?? '',
        org: org?.name ?? '',
        product: PRODUCT_NAME,
        role: role.name ?? body.role,
        link: `${app.env.APP_URL}/accept-invite?token=${token}`,
        days: INVITE_TTL_DAYS,
      }),
    );
    await writeAudit({ action: 'invite.create', entity: 'invite', entityId: String(invite._id), propertyId: propertyId ? String(propertyId) : null });
    return reply.status(201).send(ok(toInviteRecord(invite.toObject() as unknown as Record<string, unknown>, role.name)));
  });

  app.get('/api/v1/invites', { config: { permission: 'users.view' } }, async (request) => {
    const parsed = parseListQuery(request.query as Record<string, unknown>, listConfig);
    const list = await runList<InviteDoc, InviteRecord>(Invite, parsed, { map: (row) => toInviteRecord(row) });
    const roles = await loadRoles(requireOrgContext().orgId, list.data.map((i) => i.role));
    return { ...list, data: list.data.map((i) => ({ ...i, roleName: roles.get(i.role)?.name ?? null })) };
  });

  app.delete<{ Params: { id: string } }>('/api/v1/invites/:id', { config: { permission: 'users.manage' } }, async (request) => {
    const { id } = request.params;
    if (!Types.ObjectId.isValid(id)) throw notFound('Invitation');
    const invite = await Invite.findOneAndUpdate({ _id: id, status: 'pending' }, { status: 'revoked' });
    if (!invite) throw notFound('Invitation');
    await writeAudit({ action: 'invite.revoke', entity: 'invite', entityId: id });
    return ok({ revoked: true });
  });
}
