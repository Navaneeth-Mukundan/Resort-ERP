import { z } from 'zod';
import { PAYMENT_METHODS } from './bookings';
import type { BookingStatus, PaymentMethod } from './bookings';
import type { Fils } from './money';
import type { PriceBreakdown, TaxLine, TaxRule } from './pricing';
import { addDays } from './rates';
import type { DateString } from './rates';

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

const amount = z.number().int().min(1).max(1_000_000_000);
const reason = z.string().trim().min(3).max(300);
const reference = z.string().trim().max(80).default('');

/** Who the invoice is made out to. A business customer needs its TRN on it. */
export const billToSchema = z
  .object({
    name: z.string().trim().min(1).max(150),
    trn: z.union([z.literal(''), z.string().regex(/^\d{15}$/, 'A UAE TRN has 15 digits')]).default(''),
    address: z.string().trim().max(300).default(''),
  })
  .strict();
export type BillTo = z.output<typeof billToSchema>;

/** Methods that mean nothing later without a slip number or the company's name. */
export const needsReference = (method: PaymentMethod): boolean => method === 'card' || method === 'city_ledger';

const paymentPart = z
  .object({ amount, method: z.enum(PAYMENT_METHODS), reference })
  .strict()
  .refine((p) => !needsReference(p.method) || p.reference !== '', { message: 'Add the card slip number or the company', path: ['reference'] });

/** One payment, or one split over several methods. All parts are recorded together or not at all. */
export const recordPaymentsSchema = z.object({ kind: z.enum(['deposit', 'payment']).default('payment'), parts: z.array(paymentPart).min(1).max(6) }).strict();

export const refundSchema = z
  .object({
    amount,
    method: z.enum(PAYMENT_METHODS),
    reference,
    reason,
    /** Must be true to pay back more than the guest has in credit, for example a payment recorded by mistake. */
    allowOwing: z.boolean().default(false),
  })
  .strict();

export const FOLIO_KINDS = ['restaurant', 'walk_in'] as const;
const folioLine = z.object({ name: z.string().trim().min(1).max(80), quantity: z.number().int().min(1).max(999), unitPrice: z.number().int().min(0).max(1_000_000_000) }).strict();
export const createFolioSchema = z.object({ kind: z.enum(FOLIO_KINDS), name: z.string().trim().min(1).max(150), lines: z.array(folioLine).max(100).default([]) }).strict();
/** `name` and `lines` only for a folio without a booking: a booking's charges change with the booking. */
export const updateFolioSchema = z.object({ billTo: billToSchema, name: z.string().trim().min(1).max(150), lines: z.array(folioLine).max(100) }).partial().strict();

export const creditNoteSchema = z.discriminatedUnion('scope', [
  /** The invoice was wrong: all of it is credited, the charges stay and a new invoice can be issued. */
  z.object({ scope: z.literal('whole'), reason }).strict(),
  /** The guest pays less: amounts (VAT included) per invoice line come off the invoice and off the folio. */
  z.object({ scope: z.literal('amounts'), reason, lines: z.array(z.object({ index: z.number().int().min(0), amount }).strict()).min(1).max(200) }).strict(),
]);

export const emailInvoiceSchema = z.object({ to: z.string().trim().toLowerCase().email().max(254) }).strict();
export const undoStaySchema = z.object({ reason }).strict();

export type RecordPaymentsInput = z.input<typeof recordPaymentsSchema>;
export type RefundInput = z.input<typeof refundSchema>;
export type CreateFolioInput = z.input<typeof createFolioSchema>;
export type UpdateFolioInput = z.input<typeof updateFolioSchema>;
export type CreditNoteInput = z.input<typeof creditNoteSchema>;
export type FolioLine = z.output<typeof folioLine>;

// ---------------------------------------------------------------------------
// Charges and invoice lines
// ---------------------------------------------------------------------------

export interface ChargeLine {
  kind: 'room' | 'extra_guests' | 'extra' | 'tax' | 'cancellation_fee';
  /** Name of the extra or tax. */
  name: string;
  /** Rooms: which unit, and the nights from `from` up to (not including) `to`. */
  unitId: string | null;
  from: DateString | null;
  to: DateString | null;
  quantity: number;
  unitPrice: Fils;
  amount: Fils;
}

const charge = (over: Partial<ChargeLine> & Pick<ChargeLine, 'kind' | 'quantity' | 'unitPrice' | 'amount'>): ChargeLine => ({ name: '', unitId: null, from: null, to: null, ...over });

/** The charges of a price, before discount and VAT. Nights in a row at the same price are one line. */
export function chargeLines(price: PriceBreakdown, vatTaxId: string | null): ChargeLine[] {
  const lines: ChargeLine[] = [];
  for (const u of price.units) {
    for (const [kind, key] of [['room', 'rate'], ['extra_guests', 'extraGuests']] as const) {
      let run: ChargeLine | null = null;
      for (const n of u.nights) {
        if (kind === 'extra_guests' && n[key] === 0) {
          run = null;
          continue;
        }
        if (run && run.unitPrice === n[key]) {
          run.quantity += 1;
          run.amount += n[key];
          run.to = addDays(n.date, 1);
        } else {
          run = charge({ kind, unitId: u.key, from: n.date, to: addDays(n.date, 1), quantity: 1, unitPrice: n[key], amount: n[key] });
          lines.push(run);
        }
      }
    }
  }
  for (const e of price.extras) lines.push(charge({ kind: 'extra', name: e.name, quantity: e.unitPrice > 0 ? e.amount / e.unitPrice : e.quantity, unitPrice: e.unitPrice, amount: e.amount }));
  for (const t of price.taxes) if (!t.inclusive && t.id !== vatTaxId && t.amount > 0) lines.push(charge({ kind: 'tax', name: t.name, quantity: 1, unitPrice: t.amount, amount: t.amount }));
  return lines;
}

/** Shares `total` out by weight, in whole fils that add up exactly. */
export function splitByWeight(total: Fils, weights: readonly number[]): Fils[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  let seen = 0;
  let given = 0;
  return weights.map((w) => {
    if (sum === 0) return 0;
    seen += w;
    const upTo = Math.round((total * seen) / sum);
    const share = upTo - given;
    given = upTo;
    return share;
  });
}

export interface TaxedLine extends ChargeLine {
  discount: Fils;
  /** After discount, without VAT. */
  net: Fils;
  /** Basis points; 0 when no VAT applies to the line. */
  vatRate: number;
  vat: Fils;
  /** What the customer pays for the line. */
  total: Fils;
}

/** The charges with the discount and VAT of the price shared out over them. The totals add up to the price's grand total to the fils. */
export function taxedLines(price: PriceBreakdown, taxRules: readonly TaxRule[], vatTaxId: string | null): TaxedLine[] {
  const lines = chargeLines(price, vatTaxId);
  const vatLine = price.taxes.find((t) => t.id === vatTaxId);
  const rule = taxRules.find((r) => r.id === vatTaxId);
  const isRoom = (l: ChargeLine): boolean => l.kind === 'room' || l.kind === 'extra_guests';
  const discounts = splitByWeight(price.discount?.amount ?? 0, lines.map((l) => (isRoom(l) ? l.amount : 0)));
  const after = lines.map((l, i) => l.amount - discounts[i]!);
  // Without a stored rule (older bookings) VAT is taken to cover everything, as the default does.
  const covered = lines.map((l) => {
    if (l.kind !== 'tax') return rule ? rule.appliesTo.includes(isRoom(l) ? 'accommodation' : 'extras') : true;
    if (!rule) return true;
    const tax = taxRules.find((r) => r.name === l.name && r.id !== vatTaxId);
    return rule.compound && (tax?.order ?? 0) <= rule.order;
  });
  const vats = splitByWeight(vatLine?.amount ?? 0, after.map((a, i) => (covered[i] ? a : 0)));
  return lines.map((l, i) => {
    const vat = vats[i]!;
    const net = after[i]! - (vatLine?.inclusive ? vat : 0);
    return { ...l, discount: discounts[i]!, net, vatRate: vatLine && covered[i] ? vatLine.value : 0, vat, total: net + vat };
  });
}

/** A cancellation or no-show fee: it was worked out with tax in it, so the VAT is taken out of it. */
export function cancellationFeeLine(fee: Fils, price: PriceBreakdown, vatTaxId: string | null): TaxedLine {
  const rate = price.taxes.find((t) => t.id === vatTaxId)?.value ?? 0;
  const vat = Math.round((fee * rate) / (10_000 + rate));
  return { ...charge({ kind: 'cancellation_fee', quantity: 1, unitPrice: fee - vat, amount: fee - vat }), discount: 0, net: fee - vat, vatRate: rate, vat, total: fee };
}

export interface InvoiceLine {
  /** The name of the tax or fee this line is. Not on invoices from before the tax report. */
  tax?: string;
  description: string;
  quantity: number;
  unitPrice: Fils;
  discount: Fils;
  net: Fils;
  vatRate: number;
  vat: Fils;
  total: Fils;
}

export const sumLines = (lines: readonly Pick<InvoiceLine, 'net' | 'vat' | 'total'>[]) => ({
  net: lines.reduce((s, l) => s + l.net, 0),
  vat: lines.reduce((s, l) => s + l.vat, 0),
  total: lines.reduce((s, l) => s + l.total, 0),
});

/** Net and VAT per rate, highest rate first. */
export function vatSummary(lines: readonly InvoiceLine[]): { rate: number; net: Fils; vat: Fils }[] {
  const rates = [...new Set(lines.map((l) => l.vatRate))].sort((a, b) => b - a);
  return rates.map((rate) => {
    const { net, vat } = sumLines(lines.filter((l) => l.vatRate === rate));
    return { rate, net, vat };
  });
}

/** The credit-note line for `credit` (VAT included) of an invoice line. Crediting all that is left takes exactly the VAT that is left. */
export function creditLine(line: InvoiceLine, already: { total: Fils; vat: Fils }, credit: Fils): InvoiceLine {
  const vat = credit === line.total - already.total ? line.vat - already.vat : Math.round((credit * line.vat) / line.total);
  const whole = credit === line.total;
  return { ...(line.tax ? { tax: line.tax } : {}), description: line.description, quantity: whole ? line.quantity : 1, unitPrice: whole ? line.unitPrice : credit - vat, discount: whole ? line.discount : 0, net: credit - vat, vatRate: line.vatRate, vat, total: credit };
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

export type FolioKind = 'booking' | (typeof FOLIO_KINDS)[number];

/** One row of a folio. `amount` is positive for what the guest owes and negative for what lowers it; `balance` is the running balance. */
export interface FolioEntry {
  id: string;
  kind: ChargeLine['kind'] | 'discount' | 'credit_note' | 'write_off' | 'deposit' | 'payment' | 'refund';
  name: string;
  from: DateString | null;
  to: DateString | null;
  quantity: number;
  unitPrice: Fils;
  /** Taxes: rate and whether it is already in the prices (then `amount` is 0). */
  tax: Pick<TaxLine, 'name' | 'kind' | 'value' | 'inclusive'> | null;
  method: PaymentMethod | null;
  reference: string;
  reason: string;
  by: string;
  at: string | null;
  amount: Fils;
  balance: Fils;
}

export interface InvoiceSummary {
  id: string;
  type: 'invoice' | 'credit_note';
  number: string;
  issueDate: DateString;
  customerName: string;
  folioId: string;
  folioNumber: string;
  total: Fils;
  /** Invoices: how much credit notes have taken off, and whether one cancelled it as a whole. */
  credited: Fils;
  cancelled: boolean;
  /** Credit notes: the invoice they correct. */
  invoiceId: string | null;
  invoiceNumber: string;
}

export interface FolioListItem {
  id: string;
  kind: FolioKind;
  number: string;
  name: string;
  status: 'open' | 'closed';
  bookingStatus: BookingStatus | null;
  /** Arrival, or the day the folio was opened. */
  from: DateString;
  /** Departure, or the same day. */
  to: DateString;
  total: Fils;
  paid: Fils;
  balance: Fils;
}

export interface FolioRecord extends FolioListItem {
  propertyId: string;
  email: string;
  billTo: BillTo;
  entries: FolioEntry[];
  /** Editable lines of a folio without a booking. */
  lines: FolioLine[];
  credited: Fils;
  /** Cancelled bookings and folios owe nothing more than the balance; a booking still open can take a deposit above it. */
  maxPayment: Fils | null;
  invoices: InvoiceSummary[];
  /** The tax invoice in force, if any. */
  invoiceId: string | null;
  /** What the property still has to fill in before it can issue tax invoices. */
  missingForInvoice: ('legalName' | 'trn' | 'address')[];
  /** Room nights the night audit has posted so far, before tax. Null when none are. */
  posted: { nights: number; amount: Fils } | null;
}

export interface InvoiceRecord extends InvoiceSummary {
  issuedAt: string;
  issuedBy: string;
  dueDate: DateString | null;
  supplier: { legalName: string; name: string; trn: string; address: string; phone: string; email: string; website: string };
  logoUrl: string | null;
  customer: BillTo;
  /** Where the email form starts: the guest's address. */
  customerEmail: string;
  stay: { from: DateString; to: DateString; units: string[] } | null;
  lines: (InvoiceLine & { credited: Fils })[];
  net: Fils;
  vat: Fils;
  vatSummary: { rate: number; net: Fils; vat: Fils }[];
  /** As it stood when the document was issued. */
  paid: Fils;
  layout: { logoPosition: 'start' | 'end'; showStay: boolean; showPayments: boolean; bankDetails: string };
  footerNote: string;
  reason: string;
  scope: 'whole' | 'amounts' | null;
  creditNotes: InvoiceSummary[];
  emails: { to: string; at: string; by: string }[];
}

export interface PaymentListItem {
  id: string;
  folioId: string;
  folioKind: FolioKind;
  folioNumber: string;
  name: string;
  kind: 'deposit' | 'payment' | 'refund';
  amount: Fils;
  method: PaymentMethod;
  reference: string;
  reason: string;
  by: string;
  at: string;
}

export interface CashReportRow {
  userId: string | null;
  /** Empty when nobody was recorded with the payment. */
  name: string;
  methods: Record<PaymentMethod, { in: Fils; out: Fils }>;
}
export interface CashReport {
  date: DateString;
  /** True when the caller only sees their own takings. */
  ownOnly: boolean;
  users: CashReportRow[];
  totals: CashReportRow['methods'];
}
export interface OutstandingReport {
  today: DateString;
  rows: FolioListItem[];
  total: Fils;
}
