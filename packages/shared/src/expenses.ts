import { z } from 'zod';
import type { Fils } from './money';
import type { DateString } from './rates';

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export const EXPENSE_METHODS = ['cash', 'card', 'bank_transfer', 'cheque', 'petty_cash'] as const;
export type ExpenseMethod = (typeof EXPENSE_METHODS)[number];

export const EXPENSE_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

/** Expenses below this amount need no approval, until the property sets its own limit (AED 1,000). */
export const DEFAULT_APPROVAL_THRESHOLD: Fils = 100_000;
export const MAX_RECEIPTS = 5;

/** What an expense costs the business: VAT it can claim back is not a cost. */
export const expenseCost = (e: { amount: Fils; vat: Fils; vatRecoverable: boolean }): Fils => e.amount - (e.vatRecoverable ? e.vat : 0);

/** An amount below the limit is approved by itself; one at the limit is not. */
export const needsApproval = (amount: Fils, threshold: Fils): boolean => amount >= threshold;

/** The VAT inside an amount that includes it. */
export const vatInside = (amount: Fils, rate = 500): Fils => Math.round((amount * rate) / (10_000 + rate));

/** `YYYY-MM` of a day. */
export const monthOf = (day: DateString): string => day.slice(0, 7);
/** The last day of a `YYYY-MM` month. */
export const lastDayOf = (month: string): DateString => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

export interface MonthlyBudget {
  /** The first month it applies to; it stays until the next one. */
  from: string;
  /** Null: no budget from this month on. */
  amount: Fils | null;
}
/** The budget in force in a month. Null: none was set by then. */
export const budgetFor = (budgets: readonly MonthlyBudget[], month: string): Fils | null =>
  budgets.reduce<MonthlyBudget | null>((best, b) => (b.from <= month && (!best || b.from > best.from) ? b : best), null)?.amount ?? null;

/** Checks the two check digits of an IBAN (ISO 13616), so a mistyped account is caught before money is sent. */
export function isIban(value: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(value)) return false;
  let rest = 0;
  for (const ch of value.slice(4) + value.slice(0, 4)) for (const d of parseInt(ch, 36).toString()) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}

/** Categories a property starts with. Everything can be renamed, added to or switched off. */
export const DEFAULT_EXPENSE_CATEGORIES: readonly { name: string; children: readonly string[] }[] = [
  { name: 'Utilities', children: ['Electricity', 'Water', 'Internet and phone'] },
  { name: 'Staff', children: ['Salaries', 'Staff meals and transport'] },
  { name: 'Housekeeping', children: ['Laundry', 'Cleaning supplies', 'Guest supplies'] },
  { name: 'Food and beverage', children: ['Kitchen supplies', 'Beverages'] },
  { name: 'Maintenance', children: ['Repairs', 'Pool and garden', 'Spare parts'] },
  { name: 'Marketing', children: ['Online advertising', 'Photography and print'] },
  { name: 'Administration', children: ['Office supplies', 'Licences and fees', 'Bank charges'] },
];

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const id = z.string().regex(/^[0-9a-f]{24}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const money = z.number().int().min(0).max(100_000_000_00);

const expenseFields = z
  .object({
    date: day,
    categoryId: id,
    vendorId: id.nullable().default(null),
    /** What was paid or is owed, VAT included. */
    amount: money.min(1),
    /** The VAT in the amount. */
    vat: money.default(0),
    /** Whether the VAT can be claimed back. */
    vatRecoverable: z.boolean().default(false),
    paid: z.boolean().default(false),
    /** Both are needed once it is paid. */
    method: z.enum(EXPENSE_METHODS).nullable().default(null),
    paidOn: day.nullable().default(null),
    notes: z.string().trim().max(1000).default(''),
  })
  .strict();

export const expenseSchema = expenseFields.superRefine((e, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (e.vat >= e.amount) issue('vat', 'The VAT must be less than the amount');
  if (e.paid && !e.method) issue('method', 'Choose how it was paid');
  if (e.paid && !e.paidOn) issue('paidOn', 'Choose the day it was paid');
});
export type ExpenseInput = z.input<typeof expenseSchema>;

/** Any of the fields; the result is checked as a whole. `updatedAt` is the version the change was made on. */
export const updateExpenseSchema = z
  .object({ updatedAt: z.iso.datetime(), date: day, categoryId: id, vendorId: id.nullable(), amount: money.min(1), vat: money, vatRecoverable: z.boolean(), paid: z.boolean(), method: z.enum(EXPENSE_METHODS).nullable(), paidOn: day.nullable(), notes: z.string().trim().max(1000) })
  .partial()
  .required({ updatedAt: true })
  .strict();
export type UpdateExpenseInput = z.input<typeof updateExpenseSchema>;

/** `updatedAt`: the version the approver looked at, so nobody approves an amount that has just been changed. */
export const decideExpenseSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), updatedAt: z.iso.datetime() }).strict(),
  z.object({ decision: z.literal('reject'), updatedAt: z.iso.datetime(), reason: z.string().trim().min(3).max(500) }).strict(),
]);
export type DecideExpenseInput = z.input<typeof decideExpenseSchema>;

export const expenseSettingsSchema = z.object({ approvalThreshold: money }).strict();
export type ExpenseSettings = z.infer<typeof expenseSettingsSchema>;

const name = z.string().trim().min(1).max(80);
export const expenseCategorySchema = z.object({ name, parentId: id.nullable().default(null) }).strict();
export type ExpenseCategoryInput = z.input<typeof expenseCategorySchema>;
export const updateExpenseCategorySchema = z.object({ name, active: z.boolean() }).partial().strict();
export type UpdateExpenseCategoryInput = z.input<typeof updateExpenseCategorySchema>;
/** `amount: null` takes the budget away from that month on. */
export const setBudgetSchema = z.object({ from: monthSchema, amount: money.nullable() }).strict();
export type SetBudgetInput = z.input<typeof setBudgetSchema>;

/** An optional IBAN, stored without spaces. */
export const ibanField = z
  .string()
  .transform((s) => s.replace(/\s+/g, '').toUpperCase())
  .refine((s) => s === '' || isIban(s), 'This is not a valid IBAN');

const line = (max: number) => z.string().trim().max(max).default('');
export const vendorSchema = z
  .object({
    name,
    trn: z.union([z.literal(''), z.string().trim().regex(/^\d{15}$/)]).default(''),
    contactName: line(80),
    phone: line(40),
    email: z.union([z.literal(''), z.string().trim().toLowerCase().pipe(z.email().max(200))]).default(''),
    bankName: line(80),
    accountName: line(120),
    iban: ibanField.default(''),
    /** Filled in by itself when the vendor is chosen on an expense. */
    categoryId: id.nullable().default(null),
    active: z.boolean().default(true),
  })
  .strict();
export type VendorInput = z.input<typeof vendorSchema>;

export const pettyCashOpeningSchema = z.object({ date: day, amount: money }).strict();
export const pettyCashTopUpSchema = z.object({ date: day, amount: money.min(1), notes: z.string().trim().max(300).default('') }).strict();
export type PettyCashTopUpInput = z.input<typeof pettyCashTopUpSchema>;
/** Closes a month: `counted` is the cash found in the box, `expected` the balance the person was shown. */
export const reconcilePettyCashSchema = z.object({ month: monthSchema, counted: money, expected: z.number().int(), notes: z.string().trim().max(500).default('') }).strict();
export type ReconcilePettyCashInput = z.input<typeof reconcilePettyCashSchema>;
export const reopenPettyCashSchema = z.object({ month: monthSchema, reason: z.string().trim().min(3).max(500) }).strict();
export type ReopenPettyCashInput = z.input<typeof reopenPettyCashSchema>;

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

export interface ExpenseReceipt {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  /** Short-lived signed link. */
  url: string;
}

export interface ExpenseRecord {
  id: string;
  number: string;
  date: DateString;
  categoryId: string;
  categoryName: string;
  /** The category above it, for a sub-category. */
  parentName: string | null;
  vendorId: string | null;
  vendorName: string | null;
  amount: Fils;
  vat: Fils;
  vatRecoverable: boolean;
  /** Without the VAT that can be claimed back. */
  cost: Fils;
  paid: boolean;
  method: ExpenseMethod | null;
  paidOn: DateString | null;
  notes: string;
  status: ExpenseStatus;
  /** Approved without a person, because the amount was below the limit. */
  autoApproved: boolean;
  submittedBy: string;
  submittedAt: string;
  decidedBy: string;
  decidedAt: string | null;
  rejectReason: string;
  receipts: ExpenseReceipt[];
  /** Its petty cash month is closed: the money fields can no longer change. */
  locked: boolean;
  /** Whether the caller may change or delete it. */
  editable: boolean;
  /** Whether the caller may approve it now. Nobody approves what they handed in themselves, except the owner. */
  approvable: boolean;
  updatedAt: string;
}

/** The filtered expenses added up. Rejected ones are left out, unless they are what was asked for. */
export interface ExpenseSummary {
  count: number;
  amount: Fils;
  recoverableVat: Fils;
  cost: Fils;
  unpaid: Fils;
  /** Cost per main category with its sub-categories, largest first. */
  byCategory: { categoryId: string; name: string; cost: Fils; count: number; children: { categoryId: string; name: string; cost: Fils; count: number }[] }[];
}

export interface ExpenseCategoryRecord {
  id: string;
  name: string;
  parentId: string | null;
  active: boolean;
  budgets: MonthlyBudget[];
}

export interface VendorRecord {
  id: string;
  name: string;
  trn: string;
  contactName: string;
  phone: string;
  email: string;
  bankName: string;
  accountName: string;
  iban: string;
  categoryId: string | null;
  active: boolean;
}

export interface BudgetLine {
  categoryId: string;
  name: string;
  active: boolean;
  /** The budget set on the category itself. */
  ownBudget: Fils | null;
  /** What it is measured against: its own budget, or its sub-categories' added up. */
  budget: Fils | null;
  /** Approved cost of the month. */
  actual: Fils;
  /** Cost still waiting for approval. */
  pending: Fils;
}
export interface BudgetReport {
  month: string;
  rows: (BudgetLine & { children: BudgetLine[] })[];
  totals: { budget: Fils; actual: Fils; pending: Fils; /** Cost in categories without any budget. */ unbudgeted: Fils };
}

export interface PettyCashEntry {
  id: string;
  kind: 'opening' | 'top_up' | 'expense' | 'difference';
  date: DateString;
  /** Expense number, or empty. */
  number: string;
  /** Category or vendor of an expense, or the note of a top-up. */
  text: string;
  by: string;
  /** Positive: money in. */
  amount: Fils;
  balance: Fils;
  /** Expenses: still waiting for approval. */
  pending: boolean;
  /** A top-up or opening of an open month. */
  removable: boolean;
}
export interface PettyCashReconciliation {
  month: string;
  expected: Fils;
  counted: Fils;
  notes: string;
  by: string;
  at: string;
}
export interface PettyCashBook {
  month: string;
  /** False until an opening balance is set. */
  started: boolean;
  openedOn: DateString | null;
  opening: Fils;
  entries: PettyCashEntry[];
  in: Fils;
  out: Fils;
  closing: Fils;
  /** What should be in the box now. */
  balance: Fils;
  /** Days up to here are closed by a reconciliation. */
  lockedThrough: DateString | null;
  reconciliation: PettyCashReconciliation | null;
  /** Why the month cannot be reconciled yet; null when it can, or already is. */
  blocked: 'not_started' | 'not_over' | 'pending_expenses' | 'closed' | null;
}
