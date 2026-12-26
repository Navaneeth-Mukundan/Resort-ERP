import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PAYMENT_METHODS, createFolioSchema, creditNoteSchema, emailInvoiceSchema, recordPaymentsSchema, refundSchema, updateFolioSchema } from '@resort/shared';
import type { CashReport, OutstandingReport, SignedFileUrl } from '@resort/shared';
import { hasPermission } from '../../auth/access';
import { ok } from '../../core/envelope';
import { conflict, forbidden, invalid, notFound } from '../../core/errors';
import { parseListQuery } from '../../core/list';
import { requireOrgContext, runAsSystem } from '../../tenancy/context';
import { INVOICED, scopeOf } from '../bookings/routes';
import { actor, assertOffered, loadTaxRules, nextSequence, todayInZone } from '../bookings/service';
import { invoiceMail } from '../mail/templates';
import { invoicePdf } from './invoice-pdf';
import { Folio, Invoice } from './models';
import type { InvoiceRow } from './service';
import {
  FOLIO_VIEWS,
  addPayments,
  auditAccount,
  cashReport,
  creditInvoice,
  folioPrice,
  folioRecord,
  invoiceRecord,
  issueInvoice,
  listFolios,
  listPayments,
  loadAccount,
  loadInvoice,
  logoOf,
  maxPaymentOf,
  outstanding,
  summaryOf,
  writeAccount,
} from './service';

type P = { Params: { propertyId: string } };
type PF = { Params: { propertyId: string; folioId: string } };
type PI = { Params: { propertyId: string; invoiceId: string } };

const dayParam = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).default('');
const paging = (query: unknown) => parseListQuery(pick(query, ['page', 'pageSize']), { sortable: [], filterable: {} });
const pick = (query: unknown, keys: string[]): Record<string, unknown> => Object.fromEntries(Object.entries(query as Record<string, unknown>).filter(([k]) => keys.includes(k)));
const text = (query: unknown, key: string): string => String((query as Record<string, unknown>)[key] ?? '').trim();

/** Folios, payments, refunds, tax invoices, credit notes, outstanding balances and the daily cash report. */
export function billingRoutes(app: FastifyInstance): void {
  const base = '/api/v1/properties/:propertyId';
  const folio = `${base}/folios/:folioId`;
  const invoice = `${base}/invoices/:invoiceId`;

  // ---- Folios ----------------------------------------------------------------------------------------------------

  app.get<P>(`${base}/folios`, { config: { permission: 'payments.view' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const { page, pageSize } = paging(request.query);
    const view = z.enum(FOLIO_VIEWS).default('current').parse(text(request.query, 'view') || undefined);
    const { data, total } = await listFolios(scope, view, text(request.query, 'q'), page, pageSize);
    return ok(data, { page, pageSize, total });
  });

  app.post<P>(`${base}/folios`, { config: { permission: 'payments.record' } }, async (request, reply) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const body = createFolioSchema.parse(request.body);
    const date = property.day.date;
    const taxRules = await loadTaxRules(scope);
    const pricing = folioPrice(body.lines, taxRules, date);
    const year = date.slice(0, 4);
    const doc = await Folio.create({
      orgId: scope.orgId,
      propertyId: scope.propertyId,
      ...body,
      number: `${property.code}-F-${year}-${String(await nextSequence(scope, `folio:${year}`)).padStart(5, '0')}`,
      date,
      taxRules,
      pricing,
      total: pricing.grandTotal,
      balance: pricing.grandTotal,
    });
    await auditAccount(scope, await loadAccount(scope, String(doc._id)), 'create', [{ field: 'number', from: null, to: doc.number }, { field: 'total', from: null, to: doc.total }]);
    return reply.status(201).send(ok(await folioRecord(scope, String(doc._id))));
  });

  app.get<PF>(folio, { config: { permission: 'payments.view' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    return ok(await folioRecord(scope, request.params.folioId));
  });

  app.patch<PF>(folio, { config: { permission: 'payments.record' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const a = await loadAccount(scope, request.params.folioId);
    const body = updateFolioSchema.parse(request.body);
    const set: Record<string, unknown> = { ...(body.billTo ? { billTo: body.billTo } : {}), ...(body.name ? { name: body.name } : {}) };
    if (body.name !== undefined || body.lines) {
      if (a.kind === 'booking') throw invalid({ lines: 'The charges of a booking change with the booking' });
      if (body.lines) {
        if (a.row.invoiceId) throw conflict(INVOICED);
        const pricing = folioPrice(body.lines, a.row.taxRules, a.row.date);
        const balance = pricing.grandTotal - a.row.credited - a.row.paid;
        Object.assign(set, { lines: body.lines, pricing, total: pricing.grandTotal, balance });
      }
    }
    if (Object.keys(set).length > 0) {
      if (!(await writeAccount(a, { updatedAt: a.row.updatedAt }, { $set: set }))) throw conflict('This folio was just changed by someone else. Look at it again and retry.');
      await auditAccount(scope, a, 'folio_update', [
        ...(body.billTo ? [{ field: 'bill to', from: a.row.billTo?.name ?? null, to: body.billTo.name }] : []),
        ...(typeof set.total === 'number' && set.total !== a.row.total ? [{ field: 'total', from: a.row.total, to: set.total }] : []),
      ]);
    }
    return ok(await folioRecord(scope, request.params.folioId));
  });

  app.post<PF>(`${folio}/payments`, { config: { permission: 'payments.record' } }, async (request, reply) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const a = await loadAccount(scope, request.params.folioId);
    const body = recordPaymentsSchema.parse(request.body);
    body.parts.forEach((p, i) => assertOffered(property, 'paymentMethods', p.method, `parts.${i}.method`));
    const sum = body.parts.reduce((s, p) => s + p.amount, 0);
    const max = maxPaymentOf(a);
    if (max !== null && sum > max) throw conflict(max === 0 ? 'Nothing is owed on this folio' : 'The amount is more than the balance due');
    // Checked again by the write itself: the balance, and that a booking open to deposits is still open.
    await addPayments(scope, a, body.parts.map((p) => ({ kind: body.kind, ...p })), max === null && a.kind === 'booking' ? { status: a.row.status } : { balance: { $gte: sum } });
    return reply.status(201).send(ok(await folioRecord(scope, request.params.folioId)));
  });

  app.post<PF>(`${folio}/refunds`, { config: { permission: 'payments.refund' } }, async (request, reply) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const a = await loadAccount(scope, request.params.folioId);
    const { allowOwing, ...body } = refundSchema.parse(request.body);
    if (body.amount > a.row.paid) throw conflict('That is more than was paid');
    if (!allowOwing && body.amount > -a.row.balance) throw conflict('That is more than the guest has in credit. Confirm that the guest will owe it again.');
    await addPayments(scope, a, [{ kind: 'refund', ...body }], { paid: { $gte: body.amount }, ...(allowOwing ? {} : { balance: { $lte: -body.amount } }) });
    return reply.status(201).send(ok(await folioRecord(scope, request.params.folioId)));
  });

  app.post<PF>(`${folio}/invoice`, { config: { permission: 'invoices.issue' } }, async (request, reply) => {
    const { scope } = await scopeOf(request.params.propertyId);
    return reply.status(201).send(ok(await invoiceRecord(app, scope, await issueInvoice(scope, request.params.folioId))));
  });

  // ---- Invoices and credit notes -----------------------------------------------------------------------------------

  app.get<P>(`${base}/invoices`, { config: { permission: 'invoices.view' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const parsed = parseListQuery(pick(request.query, ['page', 'pageSize', 'sort', 'q', 'filter[type]']), {
      sortable: ['issuedAt', 'total', 'number'],
      filterable: { type: 'string' },
      searchable: ['number', 'folioNumber', 'customer.name', 'customer.trn'],
      defaultSort: 'issuedAt:desc',
    });
    const where = { $and: [{ propertyId: scope.propertyId }, parsed.filter] };
    const [rows, total] = await Promise.all([Invoice.find(where).sort(parsed.sort).skip(parsed.skip).limit(parsed.pageSize).lean<InvoiceRow[]>(), Invoice.countDocuments(where)]);
    return ok(rows.map(summaryOf), { page: parsed.page, pageSize: parsed.pageSize, total });
  });

  app.get<PI>(invoice, { config: { permission: 'invoices.view' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    return ok(await invoiceRecord(app, scope, await loadInvoice(scope, request.params.invoiceId)));
  });

  app.post<PI>(`${invoice}/credit-notes`, { config: { permission: 'invoices.manage' } }, async (request, reply) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const note = await creditInvoice(scope, request.params.invoiceId, creditNoteSchema.parse(request.body));
    return reply.status(201).send(ok(await invoiceRecord(app, scope, note)));
  });

  app.post<PI>(`${invoice}/email`, { config: { permission: 'invoices.issue' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const { to } = emailInvoiceSchema.parse(request.body);
    const row = await loadInvoice(scope, request.params.invoiceId);
    const pdf = await invoicePdf(row, await logoOf(app, row));
    await app.mailer.send(invoiceMail(to, 'en', { kind: row.type, number: row.number, name: row.customer.name, property: row.supplier.name, corrects: row.invoiceNumber }, { filename: `${row.number}.pdf`, content: pdf, contentType: 'application/pdf' }));
    await Invoice.updateOne({ _id: row._id }, { $push: { emails: { to, at: new Date(), by: (await actor()).by } } });
    await auditAccount(scope, await loadAccount(scope, String(row.folioId)), 'invoice_email', [{ field: 'invoice', from: null, to: row.number }]);
    return ok(await invoiceRecord(app, scope, await loadInvoice(scope, request.params.invoiceId)));
  });

  // The PDF opens in a browser tab, which cannot send the access token: a short-lived signed link, as for files.
  app.get<PI>(`${invoice}/pdf-url`, { config: { permission: 'invoices.view' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const id = String((await loadInvoice(scope, request.params.invoiceId))._id);
    const expires = Date.now() + app.env.FILE_URL_TTL_SECONDS * 1000;
    const body: SignedFileUrl = { url: `${app.env.API_URL}/api/v1/invoices/${id}/pdf?expires=${expires}&signature=${app.tokens.sign('invoice', `${id}.${expires}`)}`, expiresAt: new Date(expires).toISOString() };
    return ok(body);
  });

  app.get<{ Params: { id: string }; Querystring: { expires?: string; signature?: string } }>('/api/v1/invoices/:id/pdf', { config: { public: true } }, async (request, reply) => {
    const { id } = request.params;
    const { expires, signature } = request.query;
    if (!signature || !(Number(expires) > Date.now()) || !Types.ObjectId.isValid(id) || !app.tokens.verifySignature('invoice', `${id}.${expires}`, signature)) throw forbidden('This link is invalid or has expired');
    const pdf = await runAsSystem(async () => {
      const row = await Invoice.findById(id).lean<InvoiceRow>();
      if (!row) throw notFound('Invoice');
      return { name: row.number, bytes: await invoicePdf(row, await logoOf(app, row)) };
    });
    return reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(pdf.name)}.pdf`)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store')
      .send(pdf.bytes);
  });

  // ---- Payments and reports ----------------------------------------------------------------------------------------

  app.get<P>(`${base}/payments`, { config: { permission: 'payments.view' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const { page, pageSize } = paging(request.query);
    const query = z
      .object({ from: dayParam, to: dayParam, method: z.union([z.literal(''), z.enum(PAYMENT_METHODS)]).default(''), kind: z.union([z.literal(''), z.enum(['deposit', 'payment', 'refund'])]).default(''), q: z.string().trim().max(100).default('') })
      .parse(pick(request.query, ['from', 'to', 'method', 'kind', 'q']));
    const { data, total } = await listPayments(scope, query, property.timezone, page, pageSize);
    return ok(data, { page, pageSize, total });
  });

  app.get<P>(`${base}/reports/outstanding`, { config: { permission: 'payments.view' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const body: OutstandingReport = { today: property.day.date, ...(await outstanding(scope)) };
    return ok(body);
  });

  app.get<P>(`${base}/reports/cash`, { config: { permission: 'payments.view' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const date = dayParam.parse(text(request.query, 'date')) || todayInZone(property.timezone);
    // Without the financial reports, people see only what they took themselves.
    const ownOnly = !request.auth || !hasPermission(request.auth, 'reports.financial.view', request.params.propertyId);
    const { userId } = requireOrgContext();
    const body: CashReport = { ownOnly, ...(await cashReport(scope, date, property.timezone, ownOnly ? new Types.ObjectId(userId!) : null)) };
    return ok(body);
  });
}
