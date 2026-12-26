import { Types } from 'mongoose';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { REPORTS, REPORT_FILES, REPORT_IDS, registrationTemplateSchema, reportQuerySchema } from '@resort/shared';
import type { ReportData, ReportId, RegistrationTemplate } from '@resort/shared';
import { z } from 'zod';
import { hasPermission, resolveAccess } from '../../auth/access';
import { ok } from '../../core/envelope';
import { forbidden, notFound } from '../../core/errors';
import { requireOrgContext, runAsSystem } from '../../tenancy/context';
import { writeAudit } from '../audit/service';
import { logoOf } from '../billing/service';
import { isDuplicateKey } from '../bookings/service';
import { Organization, Property } from '../identity/models';
import type { PropertyDoc } from '../identity/models';
import { businessDay } from '../night-audit/business-day';
import type { ReportBody, ReportRequest } from './common';
import { reportExcel, reportPdf } from './files';
import type { ReportHeading } from './files';
import { RegistrationTemplateModel, registrationColumns } from './models';
import { expensesReport, outstandingReport, paymentsReport, profitLossReport, revenueReport, taxReport } from './money-reports';
import { frontDeskReport, guestsReport, occupancyReport, registrationReport, staffReport } from './stay-reports';

const BUILDERS: Record<ReportId, (r: ReportRequest) => Promise<ReportBody>> = {
  occupancy: occupancyReport,
  'front-desk': frontDeskReport,
  guests: guestsReport,
  'guest-registration': registrationReport,
  'profit-loss': profitLossReport,
  revenue: revenueReport,
  tax: taxReport,
  payments: paymentsReport,
  outstanding: outstandingReport,
  expenses: expensesReport,
  staff: staffReport,
};
const FILES = { xlsx: { write: reportExcel, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, pdf: { write: reportPdf, type: 'application/pdf' } } as const;
type PropertyRow = PropertyDoc & { _id: Types.ObjectId };

/**
 * One route per report, because each has its own permission. Without a property a report covers every property where the
 * caller has that permission.
 */
export function reportRoutes(app: FastifyInstance): void {
  async function build(request: FastifyRequest, id: ReportId, query: unknown): Promise<{ data: ReportData; rows: PropertyRow[] }> {
    const { propertyId, from, to, by } = reportQuerySchema.parse(query);
    const auth = request.auth!;
    const { permission } = REPORTS[id];
    if (propertyId && !hasPermission(auth, permission, propertyId)) throw forbidden();
    const allowed = propertyId ? [propertyId] : resolveAccess(auth, permission).propertyIds;
    const rows = await Property.find({ status: { $ne: 'draft' }, ...(allowed ? { _id: { $in: allowed } } : {}) }).sort({ name: 1 }).lean<PropertyRow[]>();
    if (rows.length === 0) throw notFound('Property');
    const properties = await Promise.all(rows.map(async (p) => { const timezone = p.timezone || 'Asia/Dubai'; return { propertyId: p._id, orgId: new Types.ObjectId(auth.orgId), name: p.name, timezone, trn: p.taxProfile?.trn ?? '', day: await businessDay(p._id, timezone) }; }));
    const everywhere = (p: 'reports.financial.view' | 'employees.documents.view') => rows.every((x) => hasPermission(auth, p, String(x._id)));
    const body = await BUILDERS[id]({ properties, from, to, by, money: everywhere('reports.financial.view'), documents: everywhere('employees.documents.view') });
    return { data: { id, from, to, properties: rows.map((p) => ({ id: String(p._id), name: p.name })), ...body }, rows };
  }

  async function headingOf(rows: PropertyRow[]): Promise<ReportHeading> {
    const { orgId } = requireOrgContext(); // not inside runAsSystem, which has no organization
    const org = await runAsSystem(() => Organization.findById(orgId).lean<{ name: string; legalName?: string }>());
    const one = rows.length === 1 ? rows[0]! : null;
    return {
      company: one?.invoiceSettings?.legalName || org?.legalName || org?.name || '',
      details: one ? [[one.address?.line1, one.address?.city].filter(Boolean).join(', '), one.taxProfile?.trn ? `TRN ${one.taxProfile.trn}` : ''].filter(Boolean).join('\n') : '',
      logo: one ? await logoOf(app, one) : null,
      createdAt: new Date().toLocaleString('en-GB', { timeZone: one?.timezone || 'Asia/Dubai', dateStyle: 'medium', timeStyle: 'short' }),
    };
  }

  for (const id of REPORT_IDS) {
    const config = { config: { permission: REPORTS[id].permission } };
    app.get(`/api/v1/reports/${id}`, config, async (request) => ok((await build(request, id, request.query)).data));

    app.get(`/api/v1/reports/${id}/export`, config, async (request, reply) => {
      const { format: raw, ...query } = request.query as Record<string, unknown>;
      const format = z.enum(REPORT_FILES).parse(raw);
      const { data, rows } = await build(request, id, query);
      const bytes = await FILES[format].write(data, await headingOf(rows));
      // Files leave the system, some with ID numbers in them: every one is logged.
      await writeAudit({ action: 'report.export', entity: 'report', entityId: request.auth!.orgId, propertyId: rows.length === 1 ? String(rows[0]!._id) : null, changes: [{ field: 'report', from: null, to: id }, { field: 'period', from: null, to: `${data.from} to ${data.to}` }, { field: 'file', from: null, to: format }] });
      return reply
        .header('content-type', FILES[format].type)
        .header('content-disposition', `attachment; filename="${id}-${data.from}-${data.to}.${format}"`)
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'private, no-store')
        .send(bytes);
    });
  }

  const template = '/api/v1/reports/guest-registration/template';
  const templateBody = async (): Promise<RegistrationTemplate> => ({ columns: await registrationColumns() });
  app.get(template, { config: { permission: REPORTS['guest-registration'].permission } }, async () => ok(await templateBody()));
  // It counts for every property, so someone limited to one cannot change it.
  app.put(template, { config: { permission: 'settings.manage' } }, async (request) => {
    if (resolveAccess(request.auth!, 'settings.manage').propertyIds !== null) throw forbidden();
    const { columns } = registrationTemplateSchema.parse(request.body);
    const before = await registrationColumns();
    const save = () => RegistrationTemplateModel.updateOne({}, { $set: { columns } });
    if ((await save()).matchedCount === 0) {
      await RegistrationTemplateModel.create({ columns }).catch(async (e: unknown) => {
        if (!isDuplicateKey(e)) throw e;
        await save(); // someone saved the first one at the same moment
      });
    }
    await writeAudit({ action: 'report.template', entity: 'report', entityId: request.auth!.orgId, changes: [{ field: 'columns', from: before.join(', '), to: columns.join(', ') }] });
    return ok(await templateBody());
  });
}
