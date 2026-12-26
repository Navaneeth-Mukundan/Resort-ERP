import mongoose, { Schema } from 'mongoose';
import { EXPENSE_METHODS, EXPENSE_STATUSES } from '@resort/shared';
import type { ExpenseMethod, ExpenseStatus, MonthlyBudget } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

type Id = mongoose.Types.ObjectId;

export interface ExpenseDoc {
  orgId?: Id;
  propertyId?: Id;
  number: string;
  date: string;
  categoryId: Id;
  vendorId: Id | null;
  amount: number;
  vat: number;
  vatRecoverable: boolean;
  /** The amount without recoverable VAT, kept so that reports can add it up. */
  cost: number;
  paid: boolean;
  method: ExpenseMethod | null;
  paidOn: string | null;
  notes: string;
  receiptIds: Id[];
  status: ExpenseStatus;
  autoApproved: boolean;
  submittedBy: string;
  submittedById: Id | null;
  submittedAt: Date;
  decidedBy: string;
  decidedById: Id | null;
  decidedAt: Date | null;
  rejectReason: string;
  createdAt: Date;
  updatedAt: Date;
}

const ref = { type: Schema.Types.ObjectId, default: null };
const text = { type: String, default: '' };

const expenseSchema = new Schema<ExpenseDoc>({
  number: { type: String, required: true },
  date: { type: String, required: true },
  categoryId: { type: Schema.Types.ObjectId, required: true },
  vendorId: ref,
  amount: { type: Number, required: true, min: 1 },
  vat: { type: Number, default: 0, min: 0 },
  vatRecoverable: { type: Boolean, default: false },
  cost: { type: Number, required: true },
  paid: { type: Boolean, default: false },
  method: { type: String, enum: [...EXPENSE_METHODS, null], default: null },
  paidOn: { type: String, default: null },
  notes: text,
  receiptIds: { type: [Schema.Types.ObjectId], default: [] },
  status: { type: String, enum: EXPENSE_STATUSES, required: true },
  autoApproved: { type: Boolean, default: false },
  submittedBy: text,
  submittedById: ref,
  submittedAt: { type: Date, required: true },
  decidedBy: text,
  decidedById: ref,
  decidedAt: { type: Date, default: null },
  rejectReason: text,
});
expenseSchema.plugin(tenancyPlugin, { property: 'required', softDelete: true });
expenseSchema.index({ propertyId: 1, number: 1 }, { unique: true });
expenseSchema.index({ propertyId: 1, date: -1 });
expenseSchema.index({ propertyId: 1, status: 1, date: -1 });
expenseSchema.index({ propertyId: 1, method: 1, paidOn: 1 });
export const Expense = mongoose.model<ExpenseDoc>('Expense', expenseSchema);

export interface ExpenseCategoryDoc {
  orgId?: Id;
  propertyId?: Id;
  name: string;
  parentId: Id | null;
  active: boolean;
  /** One row per month the budget changed, so past months keep the budget they had. */
  budgets: MonthlyBudget[];
}
const categorySchema = new Schema<ExpenseCategoryDoc>({
  name: { type: String, required: true },
  parentId: ref,
  active: { type: Boolean, default: true },
  budgets: { type: [new Schema({ from: String, amount: Number }, { _id: false })], default: [] },
});
categorySchema.plugin(tenancyPlugin, { property: 'required' });
categorySchema.index({ propertyId: 1, parentId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
export const ExpenseCategory = mongoose.model<ExpenseCategoryDoc>('ExpenseCategory', categorySchema);

export interface VendorDoc {
  orgId?: Id;
  propertyId?: Id;
  name: string;
  trn: string;
  contactName: string;
  phone: string;
  email: string;
  bankName: string;
  accountName: string;
  iban: string;
  categoryId: Id | null;
  active: boolean;
}
const vendorSchema = new Schema<VendorDoc>({
  name: { type: String, required: true },
  trn: text,
  contactName: text,
  phone: text,
  email: text,
  bankName: text,
  accountName: text,
  iban: text,
  categoryId: ref,
  active: { type: Boolean, default: true },
});
vendorSchema.plugin(tenancyPlugin, { property: 'required' });
vendorSchema.index({ propertyId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
export const Vendor = mongoose.model<VendorDoc>('Vendor', vendorSchema);

export interface PettyCashEntryDoc {
  orgId?: Id;
  propertyId?: Id;
  kind: 'opening' | 'top_up';
  date: string;
  amount: number;
  notes: string;
  by: string;
  createdAt: Date;
}
/** Money put into the box. What was paid from it are the expenses with the petty cash method, so nothing is written twice. */
const pettyCashSchema = new Schema<PettyCashEntryDoc>({
  kind: { type: String, enum: ['opening', 'top_up'], required: true },
  date: { type: String, required: true },
  amount: { type: Number, required: true, min: 0 },
  notes: text,
  by: text,
});
pettyCashSchema.plugin(tenancyPlugin, { property: 'required' });
pettyCashSchema.index({ propertyId: 1, date: 1 });
pettyCashSchema.index({ propertyId: 1 }, { unique: true, partialFilterExpression: { kind: 'opening' }, name: 'one_opening' });
export const PettyCashEntry = mongoose.model<PettyCashEntryDoc>('PettyCashEntry', pettyCashSchema);

export interface PettyCashMonthDoc {
  orgId?: Id;
  propertyId?: Id;
  month: string;
  expected: number;
  counted: number;
  notes: string;
  by: string;
  createdAt: Date;
}
/** One row per reconciled month. Days up to the end of the latest one are closed, and its count is what the next month opens with. */
const monthSchema = new Schema<PettyCashMonthDoc>({
  month: { type: String, required: true },
  expected: { type: Number, required: true },
  counted: { type: Number, required: true, min: 0 },
  notes: text,
  by: text,
});
monthSchema.plugin(tenancyPlugin, { property: 'required' });
monthSchema.index({ propertyId: 1, month: 1 }, { unique: true });
export const PettyCashMonth = mongoose.model<PettyCashMonthDoc>('PettyCashMonth', monthSchema);
