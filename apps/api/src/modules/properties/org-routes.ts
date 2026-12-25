import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { updateOrganizationSchema } from '@resort/shared';
import type { OrganizationRecord } from '@resort/shared';
import { notFound } from '../../core/errors';
import { ok } from '../../core/envelope';
import { requireOrgContext, runAsSystem } from '../../tenancy/context';
import { diffChanges, writeAudit } from '../audit/service';
import { Organization } from '../identity/models';

/** The caller's own organization: legal details that appear on invoices. */
export function organizationRoutes(app: FastifyInstance): void {
  const load = async (): Promise<OrganizationRecord> => {
    const ctx = requireOrgContext();
    const org = await runAsSystem(() => Organization.findById(new Types.ObjectId(ctx.orgId)).lean());
    if (!org) throw notFound('Organization');
    return {
      id: String(org._id),
      name: org.name,
      legalName: org.legalName ?? '',
      trn: org.trn ?? '',
      address: org.address ?? '',
      currency: org.currency ?? 'AED',
      timezone: org.timezone ?? 'Asia/Dubai',
    };
  };

  app.get('/api/v1/organization', { config: { permission: 'properties.view' } }, async () => ok(await load()));

  app.patch('/api/v1/organization', { config: { permission: 'org.manage' } }, async (request) => {
    const ctx = requireOrgContext();
    const body = updateOrganizationSchema.parse(request.body);
    const before = await load();
    await runAsSystem(() => Organization.updateOne({ _id: new Types.ObjectId(ctx.orgId) }, { $set: body }));
    const after = await load();
    await writeAudit({
      action: 'organization.update',
      entity: 'organization',
      entityId: ctx.orgId as string,
      changes: diffChanges(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>, Object.keys(body)),
    });
    return ok(after);
  });
}
