import { Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import {
  PAYMENT_METHODS,
  addDays,
  cancellationFeeLine,
  chargeLines,
  computeTaxes,
  creditLine,
  sumLines,
  taxedLines,
  vatSummary,
} from '@resort/shared';
import type {
  BillTo,
  CashReport,
  CashReportRow,
  CreditNoteInput,
  FolioEntry,
  FolioLine,
  FolioListItem,
  FolioRecord,
  InvoiceLine,
  InvoiceRecord,
  InvoiceSettings,
  InvoiceSummary,
  PaymentListItem,
  PriceBreakdown,
  TaxRule,
  TaxedLine,
} from '@resort/shared';
import { conflict, invalid, notFound } from '../../core/errors';
import { runAsSystem } from '../../tenancy/context';
import { withDeleted } from '../../tenancy/plugin';
import { writeAudit } from '../audit/service';
import type { AuditChange } from '../audit/model';
import { Booking, TaxConfig } from '../bookings/models';
import type { BookingPaymentDoc } from '../bookings/models';
import { actor, guestIdsMatching, isDuplicateKey, todayInZone } from '../bookings/service';
import type { BookingRow, Scope } from '../bookings/service';
import { FileDoc } from '../files/model';
import { signFileUrl } from '../files/signing';
import { Guest } from '../guests/models';
import { Organization, Property } from '../identity/models';
import type { PropertyDoc } from '../identity/models';
import { NightAudit } from '../night-audit/models';
import { Unit } from '../properties/models';
import { Folio, Invoice } from './models';
import type { FolioDoc, InvoiceDoc } from './models';
import { day, text } from './invoice-text';

type Row<T> = T & { _id: Types.ObjectId };
export type FolioRow = Row<FolioDoc>;
export type InvoiceRow = Row<InvoiceDoc>;

const CHANGED = 'This folio was just changed by someone else. Look at it again and retry.';
const iso = (d: Date | string): string => new Date(d).toISOString();
const oid = (id: string, what: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) throw notFound(what);
  return new Types.ObjectId(id);
};

export const DEFAULT_INVOICE_SETTINGS: InvoiceSettings = { legalName: '', prefix: '', footerNote: '', paymentTermsDays: 0, autoIssue: true, logoPosition: 'start', showStay: true, showPayments: true, bankDetails: '' };

// ---------------------------------------------------------------------------
// Accounts: a booking or a folio, seen the same way
// ---------------------------------------------------------------------------

/** A booking or a folio without one. Both carry the same money fields, so everything below works on either. */
export type Account = { kind: 'booking'; row: BookingRow } | { kind: 'folio'; row: FolioRow };

export async function loadAccount(scope: Scope, folioId: string): Promise<Account> {
  const filter = { _id: oid(folioId, 'Folio'), propertyId: scope.propertyId };
  const booking = await Booking.findOne(filter).lean<BookingRow>();
  if (booking) return { kind: 'booking', row: booking };
  const folio = await Folio.findOne(filter).lean<FolioRow>();
  if (folio) return { kind: 'folio', row: folio };
  throw notFound('Folio');
}

/** One guarded write to whichever collection the account lives in. False when `guard` no longer holds. */
export async function writeAccount(a: Account, guard: Record<string, unknown>, change: Record<string, unknown>): Promise<boolean> {
  const filter = { _id: a.row._id, ...guard };
  const res = a.kind === 'booking' ? await Booking.updateOne(filter, change) : await Folio.updateOne(filter, change);
  return res.matchedCount > 0;
}

export const numberOf = (a: Account): string => (a.kind === 'booking' ? a.row.confirmationNo : a.row.number);
const isClosedEarly = (a: Account): boolean => a.kind === 'booking' && (a.row.status === 'cancelled' || a.row.status === 'no_show');
/** What the guest is charged before credit notes: the price, or the fee of a cancelled booking less what was written off. */
const chargedOf = (a: Account): number => (isClosedEarly(a) && a.kind === 'booking' ? (a.row.cancellation?.penalty ?? 0) - (a.row.writeOff?.amount ?? 0) : a.row.total);
/** A guest who is still to stay can pay ahead. Nobody else is asked for more than they owe. */
export const maxPaymentOf = (a: Account): number | null => (a.kind === 'booking' && (a.row.status === 'confirmed' || a.row.status === 'checked_in') ? null : Math.max(0, a.row.balance));

export const auditAccount = (scope: Scope, a: Account, action: string, changes: AuditChange[]): Promise<void> =>
  writeAudit({ action: `${a.kind}.${action}`, entity: a.kind, entityId: String(a.row._id), propertyId: String(scope.propertyId), changes: changes.filter((c) => c.to !== '' && c.to !== null) });

export const vatTaxId = async (scope: Scope): Promise<string | null> => {
  const row = await withDeleted(TaxConfig.findOne({ propertyId: scope.propertyId, code: 'vat' })).select('_id').lean<{ _id: Types.ObjectId }>();
  return row ? String(row._id) : null;
};

/** The price of a folio without a booking, in the same shape as a booking's. */
export function folioPrice(lines: readonly FolioLine[], taxRules: readonly TaxRule[], date: string): PriceBreakdown {
  const extras = lines.map((l) => ({ ...l, mode: 'per_stay' as const, amount: l.quantity * l.unitPrice }));
  const extrasTotal = extras.reduce((s, e) => s + e.amount, 0);
  const taxes = computeTaxes(taxRules, { accommodation: 0, extras: extrasTotal }, 0, 0);
  const sum = (inclusive: boolean) => taxes.filter((t) => t.inclusive === inclusive).reduce((s, t) => s + t.amount, 0);
  return { arrival: date, departure: date, nights: 0, units: [], extras, accommodationTotal: 0, extrasTotal, discount: null, taxes, netTotal: extrasTotal, inclusiveTaxTotal: sum(true), exclusiveTaxTotal: sum(false), grandTotal: extrasTotal + sum(false) };
}

// ---------------------------------------------------------------------------
// Folio record
// ---------------------------------------------------------------------------

const guestName = (g?: { firstName: string; lastName: string } | null): string => (g ? `${g.firstName} ${g.lastName}`.trim() : 'Deleted guest');
const guestsById = async (ids: Types.ObjectId[]) => {
  const rows = await withDeleted(Guest.find({ _id: { $in: ids } })).select('firstName lastName email address').lean<Row<{ firstName: string; lastName: string; email: string; address?: string }>[]>();
  return new Map(rows.map((g) => [String(g._id), g]));
};
const unitNames = async (ids: string[]): Promise<Map<string, string>> => {
  const rows = await withDeleted(Unit.find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } })).select('name').lean<Row<{ name: string }>[]>();
  return new Map(rows.map((u) => [String(u._id), u.name]));
};

const isOver = (status: BookingRow['status']): boolean => status === 'checked_out' || status === 'cancelled' || status === 'no_show';

function listItem(a: Account, name: string): FolioListItem {
  const common = { id: String(a.row._id), number: numberOf(a), name, total: chargedOf(a) - (a.row.credited ?? 0), paid: a.row.paid, balance: a.row.balance };
  if (a.kind === 'booking') return { ...common, kind: 'booking', status: isOver(a.row.status) && a.row.balance === 0 ? 'closed' : 'open', bookingStatus: a.row.status, from: a.row.arrival, to: a.row.departure };
  return { ...common, kind: a.row.kind, status: a.row.invoiceId && a.row.balance === 0 ? 'closed' : 'open', bookingStatus: null, from: a.row.date, to: a.row.date };
}

export const summaryOf = (i: InvoiceRow): InvoiceSummary => ({
  id: String(i._id),
  type: i.type,
  number: i.number,
  issueDate: i.issueDate,
  customerName: i.customer.name,
  folioId: String(i.folioId),
  folioNumber: i.folioNumber,
  total: i.total,
  credited: i.credited,
  cancelled: i.cancelled,
  invoiceId: i.invoiceId ? String(i.invoiceId) : null,
  invoiceNumber: i.invoiceNumber,
});

type Money = Omit<FolioEntry, 'balance'>;
const entry = (over: Partial<Money> & Pick<Money, 'id' | 'kind' | 'amount'>): Money => ({ name: '', from: null, to: null, quantity: 1, unitPrice: 0, tax: null, method: null, reference: '', reason: '', by: '', at: null, ...over });

/** Every line of the folio with a running balance: the charges first, then what happened to the money, oldest first. */
function entriesOf(a: Account, creditNotes: InvoiceRow[], names: Map<string, string>): FolioEntry[] {
  const { pricing, payments } = a.row;
  const charges: Money[] = isClosedEarly(a)
    ? a.kind === 'booking' && (a.row.cancellation?.penalty ?? 0) > 0
      ? [entry({ id: 'fee', kind: 'cancellation_fee', unitPrice: a.row.cancellation!.penalty, amount: a.row.cancellation!.penalty })]
      : []
    : [
        ...chargeLines(pricing, null)
          .filter((l) => l.kind !== 'tax')
          .map((l, i) => entry({ id: `charge-${i}`, kind: l.kind, name: l.unitId ? names.get(l.unitId) ?? '' : l.name, from: l.from, to: l.to, quantity: l.quantity, unitPrice: l.unitPrice, amount: l.amount })),
        ...(pricing.discount ? [entry({ id: 'discount', kind: 'discount', amount: -pricing.discount.amount })] : []),
        ...pricing.taxes.filter((t) => t.amount > 0).map((t) => entry({ id: `tax-${t.id}`, kind: 'tax', name: t.name, unitPrice: t.amount, tax: { name: t.name, kind: t.kind, value: t.value, inclusive: t.inclusive }, amount: t.inclusive ? 0 : t.amount })),
      ];
  const writeOff = a.kind === 'booking' ? a.row.writeOff : null;
  const money: Money[] = [
    ...payments.map((p) => entry({ id: String(p._id), kind: p.kind, method: p.method, reference: p.reference ?? '', reason: p.reason ?? '', by: p.by ?? '', at: iso(p.at), amount: p.kind === 'refund' ? p.amount : -p.amount })),
    // Only the credit notes that lowered the bill: one that cancels a wrong invoice leaves the charges as they are.
    ...(isClosedEarly(a) && !(a.row.credited ?? 0) ? [] : creditNotes.filter((c) => c.scope === 'amounts')).map((c) => entry({ id: String(c._id), kind: 'credit_note', name: c.number, reason: c.reason, by: c.issuedBy, at: iso(c.issuedAt), amount: -c.total })),
    ...(writeOff ? [entry({ id: 'write-off', kind: 'write_off', reason: writeOff.reason, by: writeOff.by, at: iso(writeOff.at), amount: -writeOff.amount })] : []),
  ].sort((x, y) => x.at!.localeCompare(y.at!));
  let balance = 0;
  return [...charges, ...money].map((e) => ({ ...e, balance: (balance += e.amount) }));
}

async function supplierOf(scope: Scope) {
  const [property, org] = await Promise.all([
    Property.findOne({ _id: scope.propertyId }).lean<Row<PropertyDoc>>(),
    runAsSystem(() => Organization.findById(scope.orgId).lean<{ legalName?: string; trn?: string; address?: string }>()),
  ]);
  if (!property) throw notFound('Property');
  const settings: InvoiceSettings = { ...DEFAULT_INVOICE_SETTINGS, ...property.invoiceSettings };
  const a = property.address;
  const emirate = (a?.emirate ?? '').split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  const own = a?.line1 ? [a.line1, a.line2, a.city, emirate === a.city ? '' : emirate, 'United Arab Emirates'].filter(Boolean).join(', ') : '';
  const supplier: InvoiceRecord['supplier'] = {
    legalName: settings.legalName || org?.legalName || '',
    name: property.name,
    trn: property.taxProfile?.trn || org?.trn || '',
    address: own || org?.address || '',
    phone: property.contact?.phone ?? '',
    email: property.contact?.email ?? '',
    website: property.contact?.website ?? '',
  };
  const missing = (['legalName', 'trn', 'address'] as const).filter((k) => !supplier[k]);
  return { property, settings, supplier, missing };
}

const invoicesOf = (a: Account): Promise<InvoiceRow[]> => Invoice.find({ folioId: a.row._id }).sort({ issuedAt: 1, _id: 1 }).lean<InvoiceRow[]>().then((rows) => rows);

async function customerOf(a: Account): Promise<{ billTo: BillTo; name: string; email: string }> {
  if (a.kind === 'folio') return { name: a.row.name, email: '', billTo: a.row.billTo ?? { name: a.row.name, trn: '', address: '' } };
  const guest = (await guestsById([a.row.guestId])).get(String(a.row.guestId));
  const name = guestName(guest);
  return { name, email: guest?.email ?? '', billTo: a.row.billTo ?? { name, trn: '', address: guest?.address ?? '' } };
}

/** What the night audits have posted to a booking. */
async function postedNights(scope: Scope, bookingId: Types.ObjectId): Promise<FolioRecord['posted']> {
  const own = { 'charges.bookingId': String(bookingId) };
  const [row] = await NightAudit.aggregate<{ nights: number; amount: number }>([
    { $match: { propertyId: scope.propertyId, closedAt: { $ne: null }, ...own } },
    { $unwind: '$charges' },
    { $match: own },
    { $group: { _id: null, nights: { $sum: 1 }, amount: { $sum: '$charges.amount' } } },
  ]);
  return row ? { nights: row.nights, amount: row.amount } : null;
}

export async function folioRecord(scope: Scope, folioId: string): Promise<FolioRecord> {
  const a = await loadAccount(scope, folioId);
  const [customer, invoices, names, { missing }, posted] = await Promise.all([customerOf(a), invoicesOf(a), unitNames(a.row.pricing.units.map((u) => u.key)), supplierOf(scope), postedNights(scope, a.row._id)]);
  return {
    ...listItem(a, customer.name),
    propertyId: String(scope.propertyId),
    email: customer.email,
    billTo: customer.billTo,
    entries: entriesOf(a, invoices.filter((i) => i.type === 'credit_note'), names),
    lines: a.kind === 'folio' ? a.row.lines.map((l) => ({ name: l.name, quantity: l.quantity, unitPrice: l.unitPrice })) : [],
    credited: a.row.credited ?? 0,
    maxPayment: maxPaymentOf(a),
    invoices: invoices.map(summaryOf),
    invoiceId: invoices.some((i) => String(i._id) === String(a.row.invoiceId)) ? String(a.row.invoiceId) : null,
    missingForInvoice: missing,
    posted,
  };
}

// ---------------------------------------------------------------------------
// Payments and refunds
// ---------------------------------------------------------------------------

type NewPayment = Pick<BookingPaymentDoc, 'kind' | 'amount' | 'method' | 'reference'> & { reason?: string };

/**
 * Adds payments (or one refund) and moves the balance in the same write. `guard` is checked by the database at that
 * moment, so two people paying the same bill cannot both get through.
 */
export async function addPayments(scope: Scope, a: Account, rows: NewPayment[], guard: Record<string, unknown>): Promise<void> {
  const who = await actor();
  const at = new Date();
  const paid = rows.reduce((s, p) => s + (p.kind === 'refund' ? -p.amount : p.amount), 0);
  const saved = await writeAccount(a, guard, { $push: { payments: { $each: rows.map((p) => ({ ...p, at, ...who })) } }, $inc: { paid, balance: -paid } });
  if (!saved) throw conflict(CHANGED);
  await auditAccount(scope, a, rows[0]!.kind === 'refund' ? 'refund' : 'payment', [
    ...rows.flatMap((p) => [{ field: p.kind, from: null, to: p.amount }, { field: 'method', from: null, to: p.method }, { field: 'reason', from: null, to: p.reason ?? '' }]),
    { field: 'balance', from: a.row.balance, to: a.row.balance - paid },
  ]);
}

// ---------------------------------------------------------------------------
// Invoices and credit notes
// ---------------------------------------------------------------------------

type NewInvoice = Omit<InvoiceDoc, 'orgId' | 'propertyId' | 'number' | 'year' | 'sequence' | 'credited' | 'cancelled' | 'emails'>;

/**
 * Saves a document under the next number. The number is the last one plus one and the unique index settles a race, so
 * the series has no gaps: a number is only used up by a document that exists.
 */
async function insertNumbered(scope: Scope, id: Types.ObjectId, prefix: string, doc: NewInvoice): Promise<InvoiceRow> {
  const year = Number(doc.issueDate.slice(0, 4));
  for (let attempt = 0; ; attempt += 1) {
    const last = await Invoice.findOne({ propertyId: scope.propertyId, type: doc.type, year }).sort({ sequence: -1 }).select('sequence').lean<{ sequence: number }>();
    const sequence = (last?.sequence ?? 0) + 1;
    try {
      const row = await Invoice.create({ ...doc, _id: id, orgId: scope.orgId, propertyId: scope.propertyId, year, sequence, number: `${prefix}-${year}-${String(sequence).padStart(5, '0')}` });
      return row.toObject() as unknown as InvoiceRow;
    } catch (e) {
      if (attempt < 20 && isDuplicateKey(e)) continue;
      throw e;
    }
  }
}

function describe(l: TaxedLine, names: Map<string, string>): string {
  if (l.kind === 'room' || l.kind === 'extra_guests') return text(l.kind, { unit: names.get(l.unitId!) ?? '', from: day(l.from!), to: day(l.to!) });
  return l.kind === 'cancellation_fee' ? text('cancellation_fee') : l.name;
}
const toInvoiceLine = (l: TaxedLine, names: Map<string, string>): InvoiceLine => ({ ...(l.kind === 'tax' ? { tax: l.name } : {}), description: describe(l, names), quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount, net: l.net, vatRate: l.vatRate, vat: l.vat, total: l.total });

/**
 * Issues the tax invoice of a booking or folio for all of its charges. The account is claimed first (guarded by its
 * `updatedAt`), so it can never have two invoices in force and the price cannot change in between.
 * ponytail: no database transaction, because a single MongoDB node has none; a failed insert hands the claim back.
 */
export async function issueInvoice(scope: Scope, folioId: string, at = new Date()): Promise<InvoiceRow> {
  const a = await loadAccount(scope, folioId);
  const invoices = await invoicesOf(a);
  if (a.row.invoiceId && invoices.some((i) => String(i._id) === String(a.row.invoiceId))) throw conflict('A tax invoice has already been issued. Cancel it with a credit note first.');
  const { property, settings, supplier, missing } = await supplierOf(scope);
  if (missing.length > 0) throw invalid(Object.fromEntries(missing.map((k) => [k, 'Needed on a tax invoice'])), 'Complete the invoice settings of the property first');

  const names = await unitNames(a.row.pricing.units.map((u) => u.key));
  const vatId = await vatTaxId(scope);
  const taxed = isClosedEarly(a) ? [cancellationFeeLine(chargedOf(a), a.row.pricing, vatId)] : taxedLines(a.row.pricing, a.row.taxRules ?? [], vatId);
  const lines = taxed.filter((l) => l.amount > 0).map((l) => toInvoiceLine(l, names));
  if ((a.row.credited ?? 0) > 0) {
    // Reductions given on an earlier, cancelled invoice still count.
    for (const c of invoices.filter((i) => i.type === 'credit_note' && i.scope === 'amounts'))
      for (const l of c.lines) lines.push({ ...l, description: text('creditedEarlier', { number: c.number, description: l.description }), quantity: 1, unitPrice: -l.net, discount: 0, net: -l.net, vat: -l.vat, total: -l.total });
  }
  const sums = sumLines(lines);
  if (sums.total <= 0) throw conflict('There is nothing to invoice');

  const { billTo } = await customerOf(a);
  const issueDate = todayInZone(property.timezone || 'Asia/Dubai', at);
  const id = new Types.ObjectId();
  if (!(await writeAccount(a, { updatedAt: a.row.updatedAt }, { $set: { invoiceId: id } }))) throw conflict(CHANGED);
  let row: InvoiceRow;
  try {
    row = await insertNumbered(scope, id, settings.prefix || `${property.code}-INV`, {
      type: 'invoice',
      folioId: a.row._id,
      folioNumber: numberOf(a),
      issuedAt: at,
      issueDate,
      dueDate: a.row.balance > 0 ? addDays(issueDate, settings.paymentTermsDays) : null,
      issuedBy: (await actor()).by,
      supplier,
      logoFileId: property.logoFileId ?? null,
      customer: billTo,
      stay: a.kind === 'booking' ? { from: a.row.arrival, to: a.row.departure, units: [...new Set(a.row.pricing.units.map((u) => names.get(u.key) ?? ''))] } : null,
      lines,
      ...sums,
      paid: Math.min(a.row.paid, sums.total),
      layout: { logoPosition: settings.logoPosition, showStay: settings.showStay, showPayments: settings.showPayments, bankDetails: settings.bankDetails },
      footerNote: settings.footerNote,
      invoiceId: null,
      invoiceNumber: '',
      reason: '',
      scope: null,
      lineIndexes: [],
    });
  } catch (e) {
    await writeAccount(a, { invoiceId: id }, { $set: { invoiceId: null } });
    throw e;
  }
  await auditAccount(scope, a, 'invoice', [{ field: 'invoice', from: null, to: row.number }, { field: 'total', from: null, to: row.total }]);
  return row;
}

/** Check-out issues the invoice by itself. A property that has not filled in its legal details yet can still check guests out. */
export async function autoIssue(app: FastifyInstance, scope: Scope, bookingId: Types.ObjectId): Promise<void> {
  const [{ settings, missing }, booking] = await Promise.all([supplierOf(scope), Booking.findOne({ _id: bookingId }).lean<BookingRow>()]);
  if (!settings.autoIssue || missing.length > 0 || !booking || booking.invoiceId || booking.total - (booking.credited ?? 0) <= 0) return;
  try {
    await issueInvoice(scope, String(bookingId));
  } catch (error) {
    // The guest has left: the check-out stands and the invoice can be issued from the folio.
    app.log.error({ err: error, bookingId: String(bookingId) }, 'the invoice could not be issued at check-out');
  }
}

export async function loadInvoice(scope: Scope, invoiceId: string): Promise<InvoiceRow> {
  const row = await Invoice.findOne({ _id: oid(invoiceId, 'Invoice'), propertyId: scope.propertyId }).lean<InvoiceRow>();
  if (!row) throw notFound('Invoice');
  return row;
}

/** What credit notes have already taken off each line of an invoice. */
function creditedPerLine(invoice: InvoiceRow, notes: InvoiceRow[]): { total: number; vat: number }[] {
  const out = invoice.lines.map(() => ({ total: 0, vat: 0 }));
  for (const n of notes) n.lines.forEach((l, i) => {
    const target = out[n.lineIndexes[i]!]!;
    target.total += l.total;
    target.vat += l.vat;
  });
  return out;
}

export async function creditInvoice(scope: Scope, invoiceId: string, input: CreditNoteInput): Promise<InvoiceRow> {
  const invoice = await loadInvoice(scope, invoiceId);
  if (invoice.type !== 'invoice') throw conflict('A credit note cannot be credited');
  if (invoice.cancelled) throw conflict('This invoice is already fully credited');
  const already = creditedPerLine(invoice, await Invoice.find({ invoiceId: invoice._id }).lean<InvoiceRow[]>());
  const wanted = input.scope === 'whole' ? invoice.lines.map((l, index) => ({ index, amount: l.total - already[index]!.total })).filter((l) => l.amount !== 0) : input.lines;
  if (input.scope === 'amounts') {
    if (new Set(wanted.map((l) => l.index)).size !== wanted.length) throw invalid({ lines: 'Each line can be credited once per credit note' });
    wanted.forEach((l, i) => {
      const line = invoice.lines[l.index];
      if (!line || l.amount > line.total - already[l.index]!.total) throw invalid({ [`lines.${i}.amount`]: 'That is more than is left on this line' });
    });
  }
  const lines = wanted.map((l) => creditLine(invoice.lines[l.index]!, already[l.index]!, l.amount));
  const sums = sumLines(lines);
  if (sums.total > invoice.total - invoice.credited) throw invalid({ lines: 'That is more than is left on the invoice' });
  const whole = input.scope === 'whole';
  const full = whole || sums.total === invoice.total - invoice.credited;

  const claimed = await Invoice.updateOne({ _id: invoice._id, cancelled: false, credited: invoice.credited }, { $inc: { credited: sums.total }, $set: { cancelled: full } });
  if (claimed.matchedCount === 0) throw conflict('This invoice was just credited by someone else. Look at it again and retry.');
  const { property, supplier } = await supplierOf(scope);
  const at = new Date();
  let note: InvoiceRow;
  try {
    note = await insertNumbered(scope, new Types.ObjectId(), `${property.invoiceSettings?.prefix || property.code}-CN`, {
      type: 'credit_note',
      folioId: invoice.folioId,
      folioNumber: invoice.folioNumber,
      issuedAt: at,
      issueDate: todayInZone(property.timezone || 'Asia/Dubai', at),
      dueDate: null,
      issuedBy: (await actor()).by,
      supplier: supplier.trn && supplier.legalName ? supplier : invoice.supplier,
      logoFileId: property.logoFileId ?? null,
      customer: invoice.customer,
      stay: invoice.stay,
      lines,
      ...sums,
      paid: 0,
      layout: invoice.layout,
      footerNote: invoice.footerNote,
      invoiceId: invoice._id,
      invoiceNumber: invoice.number,
      reason: input.reason,
      scope: input.scope,
      lineIndexes: wanted.map((l) => l.index),
    });
  } catch (e) {
    await Invoice.updateOne({ _id: invoice._id }, { $inc: { credited: -sums.total }, $set: { cancelled: false } });
    throw e;
  }
  const a = await loadAccount(scope, String(invoice.folioId));
  await writeAccount(a, {}, {
    ...(full ? { $set: { invoiceId: null } } : {}),
    ...(whole ? {} : { $inc: { credited: sums.total, balance: -sums.total } }),
  });
  if (!whole && a.kind === 'booking' && a.row.status === 'checked_out') await Guest.updateOne({ _id: a.row.guestId }, { $inc: { totalSpend: -sums.total } });
  await auditAccount(scope, a, 'credit_note', [
    { field: 'credit note', from: null, to: note.number },
    { field: 'invoice', from: null, to: invoice.number },
    { field: 'credited', from: null, to: sums.total },
    { field: 'reason', from: null, to: input.reason },
  ]);
  return note;
}

export async function invoiceRecord(app: FastifyInstance, scope: Scope, row: InvoiceRow): Promise<InvoiceRecord> {
  const notes = row.type === 'invoice' ? await Invoice.find({ invoiceId: row._id }).sort({ issuedAt: 1 }).lean<InvoiceRow[]>() : [];
  const credited = creditedPerLine(row, notes);
  const customer = await customerOf(await loadAccount(scope, String(row.folioId)));
  return {
    ...summaryOf(row),
    issuedAt: iso(row.issuedAt),
    issuedBy: row.issuedBy,
    dueDate: row.dueDate,
    supplier: row.supplier,
    logoUrl: row.logoFileId ? signFileUrl(app, String(row.logoFileId)).url : null,
    customer: row.customer,
    customerEmail: customer.email,
    stay: row.stay,
    lines: row.lines.map((l, i) => ({ ...l, credited: credited[i]!.total })),
    net: row.net,
    vat: row.vat,
    vatSummary: vatSummary(row.lines),
    paid: row.paid,
    layout: row.layout,
    footerNote: row.footerNote,
    reason: row.reason,
    scope: row.scope,
    creditNotes: notes.map(summaryOf),
    emails: row.emails.map((e) => ({ to: e.to, at: iso(e.at), by: e.by })),
  };
}

/** The logo as it was when the document was issued, even if the property has another one now. */
export async function logoOf(app: FastifyInstance, row: { logoFileId?: Types.ObjectId | null }): Promise<Buffer | null> {
  if (!row.logoFileId) return null;
  const file = await withDeleted(FileDoc.findOne({ _id: row.logoFileId })).select('storageKey').lean<{ storageKey: string }>();
  if (!file || !(await app.storage.exists(file.storageKey))) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of await app.storage.read(file.storageKey)) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

// ---------------------------------------------------------------------------
// Lists and reports
// ---------------------------------------------------------------------------

export const FOLIO_VIEWS = ['current', 'refund_due', 'upcoming', 'closed', 'all'] as const;
export type FolioView = (typeof FOLIO_VIEWS)[number];
const OVER = ['checked_out', 'cancelled', 'no_show'];
const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What belongs to a view, for bookings and for folios without one. Null: none of that kind. */
const VIEW: Record<FolioView, { booking: object; folio: object | null }> = {
  current: { booking: { $or: [{ status: 'checked_in' }, { status: { $in: OVER }, balance: { $ne: 0 } }] }, folio: { $or: [{ invoiceId: null }, { balance: { $ne: 0 } }] } },
  refund_due: { booking: { status: { $in: OVER }, balance: { $lt: 0 } }, folio: { balance: { $lt: 0 } } },
  upcoming: { booking: { status: 'confirmed' }, folio: null },
  closed: { booking: { status: { $in: OVER }, balance: 0 }, folio: { invoiceId: { $ne: null }, balance: 0 } },
  all: { booking: {}, folio: {} },
};

async function toItems(bookings: BookingRow[], folios: FolioRow[]): Promise<FolioListItem[]> {
  const guests = await guestsById(bookings.map((b) => b.guestId));
  return [...bookings.map((row) => listItem({ kind: 'booking', row }, guestName(guests.get(String(row.guestId))))), ...folios.map((row) => listItem({ kind: 'folio', row }, row.name))].sort((x, y) => y.to.localeCompare(x.to) || y.number.localeCompare(x.number));
}

/** Bookings and other folios in one list, latest departure first. Each collection gives its first rows up to the page's end, and the page is cut from the merged list. */
export async function listFolios(scope: Scope, view: FolioView, q: string, page: number, pageSize: number): Promise<{ data: FolioListItem[]; total: number }> {
  const rx = q ? new RegExp(escapeRegex(q), 'i') : null;
  const bookingWhere = { $and: [{ propertyId: scope.propertyId }, VIEW[view].booking, ...(rx ? [{ $or: [{ confirmationNo: rx }, { guestId: { $in: await guestIdsMatching(q) } }] }] : [])] } as QueryFilter<unknown>;
  const folioWhere = VIEW[view].folio ? ({ $and: [{ propertyId: scope.propertyId }, VIEW[view].folio, ...(rx ? [{ $or: [{ number: rx }, { name: rx }] }] : [])] } as QueryFilter<unknown>) : null;
  const upTo = page * pageSize;
  const [bookings, folios, n, m] = await Promise.all([
    Booking.find(bookingWhere).sort({ departure: -1, confirmationNo: -1 }).limit(upTo).lean<BookingRow[]>(),
    folioWhere ? Folio.find(folioWhere).sort({ date: -1, number: -1 }).limit(upTo).lean<FolioRow[]>() : [],
    Booking.countDocuments(bookingWhere),
    folioWhere ? Folio.countDocuments(folioWhere) : 0,
  ]);
  return { data: (await toItems(bookings, folios)).slice(upTo - pageSize, upTo), total: n + m };
}

/** Everyone who owes money now: guests in house, guests who left, unpaid cancellation fees and open folios. A stay still to come is not due yet. */
export async function outstanding(scope: Scope): Promise<{ rows: FolioListItem[]; total: number }> {
  const [bookings, folios] = await Promise.all([
    Booking.find({ propertyId: scope.propertyId, status: { $ne: 'confirmed' }, balance: { $gt: 0 } }).lean<BookingRow[]>(),
    Folio.find({ propertyId: scope.propertyId, balance: { $gt: 0 } }).lean<FolioRow[]>(),
  ]);
  const rows = (await toItems(bookings, folios)).reverse(); // the longest overdue first
  return { rows, total: rows.reduce((s, r) => s + r.balance, 0) };
}

/** What should be settled by the end of `date` and is not: guests who left or leave by then, closed bookings and open folios, owing or in credit. */
export async function unbalanced(scope: Scope, date: string): Promise<FolioListItem[]> {
  const [bookings, folios] = await Promise.all([
    Booking.find({ propertyId: scope.propertyId, balance: { $ne: 0 }, $or: [{ status: { $in: ['checked_out', 'cancelled', 'no_show'] } }, { status: 'checked_in', departure: { $lte: date } }] }).lean<BookingRow[]>(),
    Folio.find({ propertyId: scope.propertyId, balance: { $ne: 0 } }).lean<FolioRow[]>(),
  ]);
  return (await toItems(bookings, folios)).reverse();
}

/** The moment a day begins at the property. */
export function startOfDay(date: string, timeZone: string): Date {
  const utc = Date.parse(`${date}T00:00:00Z`);
  const local = Date.parse(`${new Date(utc).toLocaleString('sv-SE', { timeZone }).replace(' ', 'T')}Z`);
  return new Date(utc - (local - utc));
}

type PaymentRow = { _id: Types.ObjectId; number: string; kind?: PaymentListItem['folioKind']; name?: string; guestId?: Types.ObjectId; payment: BookingPaymentDoc };
export interface PaymentQuery {
  from: string;
  to: string;
  method: string;
  kind: string;
  q: string;
}

function paymentFilter(q: PaymentQuery, timeZone: string): Record<string, unknown> {
  const at = { ...(q.from ? { $gte: startOfDay(q.from, timeZone) } : {}), ...(q.to ? { $lt: startOfDay(addDays(q.to, 1), timeZone) } : {}) };
  return { ...(Object.keys(at).length ? { at } : {}), ...(q.method ? { method: q.method } : {}), ...(q.kind ? { kind: q.kind } : {}) };
}

export async function listPayments(scope: Scope, query: PaymentQuery, timeZone: string, page: number, pageSize: number): Promise<{ data: PaymentListItem[]; total: number }> {
  const one = paymentFilter(query, timeZone);
  const each = Object.fromEntries(Object.entries(one).map(([k, v]) => [`payments.${k}`, v]));
  const rx = query.q ? new RegExp(escapeRegex(query.q), 'i') : null;
  const guests = rx ? await guestIdsMatching(query.q) : [];
  const upTo = page * pageSize;
  const pipeline = (search: object[], project: object) => [
    { $match: { propertyId: scope.propertyId, payments: { $elemMatch: one } } },
    { $unwind: '$payments' },
    { $match: { ...each, ...(rx ? { $or: [...search, { 'payments.reference': rx }] } : {}) } },
    { $facet: { rows: [{ $sort: { 'payments.at': -1 as const } }, { $limit: upTo }, { $project: { ...project, payment: '$payments' } }], count: [{ $count: 'n' }] } },
  ];
  type Out = { rows: PaymentRow[]; count: { n: number }[] };
  const [[b], [f]] = await Promise.all([
    Booking.aggregate<Out>(pipeline([{ confirmationNo: rx }, { guestId: { $in: guests } }], { number: '$confirmationNo', guestId: 1 })),
    Folio.aggregate<Out>(pipeline([{ number: rx }, { name: rx }], { number: 1, name: 1, kind: 1 })),
  ]);
  const rows = [...b!.rows, ...f!.rows].sort((x, y) => +new Date(y.payment.at) - +new Date(x.payment.at)).slice(upTo - pageSize, upTo);
  const names = await guestsById(rows.flatMap((r) => (r.guestId ? [r.guestId] : [])));
  return {
    total: (b!.count[0]?.n ?? 0) + (f!.count[0]?.n ?? 0),
    data: rows.map(({ payment: p, ...r }) => ({ id: String(p._id), folioId: String(r._id), folioKind: r.kind ?? 'booking', folioNumber: r.number, name: r.name ?? guestName(names.get(String(r.guestId))), kind: p.kind, amount: p.amount, method: p.method, reference: p.reference ?? '', reason: p.reason ?? '', by: p.by ?? '', at: iso(p.at) })),
  };
}

const noMoney = (): CashReportRow['methods'] => Object.fromEntries(PAYMENT_METHODS.map((m) => [m, { in: 0, out: 0 }])) as CashReportRow['methods'];

/** What each person took in and paid out on a day, by method. `only`: just that person's. */
export async function cashReport(scope: Scope, date: string, timeZone: string, only: Types.ObjectId | null): Promise<Omit<CashReport, 'ownOnly'>> {
  return { date, ...(await cashBetween(scope, startOfDay(date, timeZone), startOfDay(addDays(date, 1), timeZone), only)) };
}

/** Payments and refunds from `from` until just before `to`. */
export async function cashBetween(scope: Scope, from: Date, to: Date, only: Types.ObjectId | null = null): Promise<Pick<CashReport, 'users' | 'totals'>> {
  const at = { $gte: from, $lt: to };
  const pipeline = [
    { $match: { propertyId: scope.propertyId, 'payments.at': at } },
    { $unwind: '$payments' },
    { $match: { 'payments.at': at, ...(only ? { 'payments.userId': only } : {}) } },
    { $group: { _id: { user: '$payments.userId', name: '$payments.by', method: '$payments.method', refund: { $eq: ['$payments.kind', 'refund'] } }, amount: { $sum: '$payments.amount' } } },
  ];
  type Out = { _id: { user?: Types.ObjectId | null; name?: string; method: keyof CashReportRow['methods']; refund: boolean }; amount: number };
  const groups = (await Promise.all([Booking.aggregate<Out>(pipeline), Folio.aggregate<Out>(pipeline)])).flat();
  const users = new Map<string, CashReportRow>();
  const totals = noMoney();
  for (const { _id: g, amount } of groups) {
    const userId = g.user ? String(g.user) : null;
    const key = userId ?? `name:${g.name ?? ''}`;
    const row = users.get(key) ?? { userId, name: g.name ?? '', methods: noMoney() };
    users.set(key, row);
    row.methods[g.method][g.refund ? 'out' : 'in'] += amount;
    totals[g.method][g.refund ? 'out' : 'in'] += amount;
  }
  return { users: [...users.values()].sort((x, y) => x.name.localeCompare(y.name)), totals };
}
