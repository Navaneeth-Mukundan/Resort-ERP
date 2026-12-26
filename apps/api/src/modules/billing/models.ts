import mongoose, { Schema } from 'mongoose';
import { FOLIO_KINDS } from '@resort/shared';
import type { BillTo, FolioLine, InvoiceLine, InvoiceRecord, PriceBreakdown, TaxRule } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';
import { paymentSchema } from '../bookings/models';
import type { BookingPaymentDoc } from '../bookings/models';

type Id = mongoose.Types.ObjectId;

/**
 * A bill without a booking (restaurant table, walk-in guest). A booking is its own folio: its charges, payments and
 * balance live on the booking, so there is never a second copy to keep in step.
 */
export interface FolioDoc {
  orgId?: Id;
  propertyId?: Id;
  kind: (typeof FOLIO_KINDS)[number];
  number: string;
  name: string;
  /** The day it was opened, at the property. */
  date: string;
  lines: FolioLine[];
  pricing: PriceBreakdown;
  taxRules: TaxRule[];
  total: number;
  credited: number;
  paid: number;
  balance: number;
  payments: BookingPaymentDoc[];
  billTo: BillTo | null;
  invoiceId: Id | null;
  createdAt: Date;
  updatedAt: Date;
}

const folioSchema = new Schema<FolioDoc>(
  {
    kind: { type: String, enum: FOLIO_KINDS, required: true },
    number: { type: String, required: true },
    name: { type: String, required: true },
    date: { type: String, required: true },
    lines: { type: [new Schema({ name: String, quantity: Number, unitPrice: Number }, { _id: false })], default: [] },
    pricing: { type: Schema.Types.Mixed, required: true },
    taxRules: { type: Schema.Types.Mixed, default: [] },
    total: { type: Number, required: true, min: 0 },
    credited: { type: Number, default: 0, min: 0 },
    paid: { type: Number, default: 0, min: 0 },
    balance: { type: Number, required: true },
    payments: { type: [paymentSchema], default: [] },
    billTo: { type: new Schema({ name: String, trn: String, address: String }, { _id: false }), default: null },
    invoiceId: { type: Schema.Types.ObjectId, default: null },
  },
  { minimize: false },
);
folioSchema.plugin(tenancyPlugin, { property: 'required' });
folioSchema.index({ propertyId: 1, number: 1 }, { unique: true });
folioSchema.index({ propertyId: 1, date: -1 });
folioSchema.index({ propertyId: 1, 'payments.at': -1 });
export const Folio = mongoose.model<FolioDoc>('Folio', folioSchema);

export interface InvoiceDoc {
  orgId?: Id;
  propertyId?: Id;
  type: 'invoice' | 'credit_note';
  number: string;
  year: number;
  sequence: number;
  /** The booking or folio it bills. */
  folioId: Id;
  folioNumber: string;
  issuedAt: Date;
  issueDate: string;
  dueDate: string | null;
  issuedBy: string;
  supplier: InvoiceRecord['supplier'];
  logoFileId: Id | null;
  customer: BillTo;
  stay: InvoiceRecord['stay'];
  lines: InvoiceLine[];
  net: number;
  vat: number;
  total: number;
  paid: number;
  layout: InvoiceRecord['layout'];
  footerNote: string;
  /** Credit notes: what they correct, and which invoice line each of their lines belongs to. */
  invoiceId: Id | null;
  invoiceNumber: string;
  reason: string;
  scope: 'whole' | 'amounts' | null;
  lineIndexes: number[];
  /** The only fields that change after issue. They are about the document, not on it. */
  credited: number;
  cancelled: boolean;
  emails: { to: string; at: Date; by: string }[];
}

const fixed = <T extends object>(type: T) => ({ ...type, immutable: true });
const mixed = { type: Schema.Types.Mixed };

/**
 * Tax invoices and credit notes. Everything printed on the document is copied in when it is issued and is immutable:
 * a mistake is corrected with a credit note. Numbers run without gaps per property, type and year.
 */
const invoiceSchema = new Schema<InvoiceDoc>(
  {
    type: fixed({ type: String, enum: ['invoice', 'credit_note'], required: true }),
    number: fixed({ type: String, required: true }),
    year: fixed({ type: Number, required: true }),
    sequence: fixed({ type: Number, required: true }),
    folioId: fixed({ type: Schema.Types.ObjectId, required: true, index: true }),
    folioNumber: fixed({ type: String, required: true }),
    issuedAt: fixed({ type: Date, required: true }),
    issueDate: fixed({ type: String, required: true }),
    dueDate: fixed({ type: String, default: null }),
    issuedBy: fixed({ type: String, default: '' }),
    supplier: fixed({ ...mixed, required: true }),
    logoFileId: fixed({ type: Schema.Types.ObjectId, default: null }),
    customer: fixed({ ...mixed, required: true }),
    stay: fixed({ ...mixed, default: null }),
    lines: fixed({ ...mixed, required: true }),
    net: fixed({ type: Number, required: true }),
    vat: fixed({ type: Number, required: true }),
    total: fixed({ type: Number, required: true }),
    paid: fixed({ type: Number, default: 0 }),
    layout: fixed({ ...mixed, required: true }),
    footerNote: fixed({ type: String, default: '' }),
    invoiceId: fixed({ type: Schema.Types.ObjectId, default: null, index: true }),
    invoiceNumber: fixed({ type: String, default: '' }),
    reason: fixed({ type: String, default: '' }),
    scope: fixed({ type: String, default: null }),
    lineIndexes: fixed({ type: [Number], default: [] }),
    credited: { type: Number, default: 0, min: 0 },
    cancelled: { type: Boolean, default: false },
    emails: { type: [new Schema({ to: String, at: Date, by: String }, { _id: false })], default: [] },
  },
  { minimize: false },
);
invoiceSchema.plugin(tenancyPlugin, { property: 'required' });
invoiceSchema.index({ propertyId: 1, type: 1, year: 1, sequence: 1 }, { unique: true });
invoiceSchema.index({ propertyId: 1, number: 1 }, { unique: true });
invoiceSchema.index({ propertyId: 1, issuedAt: -1 });
export const Invoice = mongoose.model<InvoiceDoc>('Invoice', invoiceSchema);
