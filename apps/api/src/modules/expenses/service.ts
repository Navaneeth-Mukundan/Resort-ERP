import { Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { DEFAULT_APPROVAL_THRESHOLD, DEFAULT_EXPENSE_CATEGORIES, budgetFor, expenseCost, expenseSchema, lastDayOf, needsApproval } from '@resort/shared';
import type { BudgetLine, BudgetReport, DecideExpenseInput, ExpenseCategoryRecord, ExpenseInput, ExpenseRecord, ExpenseSummary, UpdateExpenseInput, VendorRecord } from '@resort/shared';
import { conflict, forbidden, invalid, notFound } from '../../core/errors';
import { diffChanges, writeAudit } from '../audit/service';
import { actor, isDuplicateKey, nextSequence } from '../bookings/service';
import type { PropertyInfo, Scope } from '../bookings/service';
import { FileDoc } from '../files/model';
import { signFileUrl } from '../files/signing';
import { Property } from '../identity/models';
import { Expense, ExpenseCategory, Vendor } from './models';
import type { ExpenseCategoryDoc, ExpenseDoc, VendorDoc } from './models';
import { assertPettyCashDay, lockedThrough } from './petty-cash';

type Row<T> = T & { _id: Types.ObjectId };
export type ExpenseRow = Row<ExpenseDoc>;
export type CategoryRow = Row<ExpenseCategoryDoc>;

/** What the caller may do with expenses at the property. Without `all` they only see what they handed in themselves. */
export interface ExpenseAccess {
  userId: Types.ObjectId;
  all: boolean;
  create: boolean;
  approve: boolean;
  /** The owner: may also approve what they handed in themselves. */
  override: boolean;
}

const CHANGED = 'This expense was just changed by someone else. Look at it again and retry.';

export const oid = (id: string, what: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) throw notFound(what);
  return new Types.ObjectId(id);
};

export async function approvalThreshold(scope: Scope): Promise<number> {
  const p = await Property.findOne({ _id: scope.propertyId }).select('expenseSettings').lean<{ expenseSettings?: { approvalThreshold?: number } }>();
  return p?.expenseSettings?.approvalThreshold ?? DEFAULT_APPROVAL_THRESHOLD;
}

// ---------------------------------------------------------------------------
// Categories and budgets
// ---------------------------------------------------------------------------

/** The property's categories by name. A property without any gets the standard list. */
export async function loadCategories(scope: Scope): Promise<CategoryRow[]> {
  const find = () => ExpenseCategory.find({ propertyId: scope.propertyId }).collation({ locale: 'en' }).sort({ name: 1 }).lean<CategoryRow[]>();
  const rows = await find();
  if (rows.length > 0) return rows;
  try {
    for (const { name, children } of DEFAULT_EXPENSE_CATEGORIES) {
      const parent = await ExpenseCategory.create({ ...scope, name });
      await ExpenseCategory.insertMany(children.map((child) => ({ ...scope, name: child, parentId: parent._id })));
    }
  } catch (e) {
    // Two first visits at once: the other one is writing the same list.
    if (!isDuplicateKey(e)) throw e;
  }
  return find();
}

export const toCategory = (c: CategoryRow): ExpenseCategoryRecord => ({ id: String(c._id), name: c.name, parentId: c.parentId ? String(c.parentId) : null, active: c.active, budgets: c.budgets.map(({ from, amount }) => ({ from, amount: amount ?? null })) });

export const toVendor = (v: Row<VendorDoc>, bank: boolean): VendorRecord => ({
  id: String(v._id),
  name: v.name,
  trn: v.trn,
  contactName: v.contactName,
  phone: v.phone,
  email: v.email,
  bankName: bank ? v.bankName : '',
  accountName: bank ? v.accountName : '',
  iban: bank ? v.iban : '',
  categoryId: v.categoryId ? String(v.categoryId) : null,
  active: v.active,
});

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

const isOwn = (e: ExpenseRow, who: ExpenseAccess): boolean => String(e.submittedById) === String(who.userId);
const editable = (e: ExpenseRow, who: ExpenseAccess): boolean => who.approve || (who.create && e.status !== 'approved' && isOwn(e, who));
/** Above the limit a second person looks at it, so the one who handed it in cannot approve it. */
const needsOther = (e: ExpenseRow, who: ExpenseAccess): boolean => isOwn(e, who) && !who.override;
const isLocked = (e: Pick<ExpenseDoc, 'paid' | 'method' | 'paidOn' | 'status'>, through: string | null): boolean => Boolean(e.status !== 'rejected' && e.paid && e.method === 'petty_cash' && through && e.paidOn && e.paidOn <= through);

export async function toExpenses(app: FastifyInstance, scope: Scope, rows: ExpenseRow[], who: ExpenseAccess): Promise<ExpenseRecord[]> {
  const [categories, vendors, files, through] = await Promise.all([
    ExpenseCategory.find({ propertyId: scope.propertyId }).select('name parentId').lean<CategoryRow[]>(),
    Vendor.find({ _id: { $in: rows.flatMap((r) => (r.vendorId ? [r.vendorId] : [])) } }).select('name').lean<Row<{ name: string }>[]>(),
    FileDoc.find({ _id: { $in: rows.flatMap((r) => r.receiptIds) } }).select('name mimeType size').lean<Row<{ name: string; mimeType: string; size: number }>[]>(),
    lockedThrough(scope),
  ]);
  const byId = <T extends { _id: Types.ObjectId }>(list: T[]) => new Map(list.map((x) => [String(x._id), x]));
  const [cats, vens, docs] = [byId(categories), byId(vendors), byId(files)];
  return rows.map((e) => {
    const category = cats.get(String(e.categoryId));
    return {
      id: String(e._id),
      number: e.number,
      date: e.date,
      categoryId: String(e.categoryId),
      categoryName: category?.name ?? '',
      parentName: category?.parentId ? cats.get(String(category.parentId))?.name ?? null : null,
      vendorId: e.vendorId ? String(e.vendorId) : null,
      vendorName: e.vendorId ? vens.get(String(e.vendorId))?.name ?? null : null,
      amount: e.amount,
      vat: e.vat,
      vatRecoverable: e.vatRecoverable,
      cost: e.cost,
      paid: e.paid,
      method: e.method,
      paidOn: e.paidOn,
      notes: e.notes,
      status: e.status,
      autoApproved: e.autoApproved,
      submittedBy: e.submittedBy,
      submittedAt: e.submittedAt.toISOString(),
      decidedBy: e.decidedBy,
      decidedAt: e.decidedAt?.toISOString() ?? null,
      rejectReason: e.rejectReason,
      receipts: e.receiptIds.flatMap((id) => {
        const f = docs.get(String(id));
        return f ? [{ id: String(id), name: f.name, mimeType: f.mimeType, size: f.size, url: signFileUrl(app, String(id)).url }] : [];
      }),
      locked: isLocked(e, through),
      editable: editable(e, who),
      approvable: e.status === 'pending' && who.approve && !needsOther(e, who),
      updatedAt: e.updatedAt.toISOString(),
    };
  });
}

/** An expense the caller may see: somebody else's looks like a missing one to people who only see their own. */
export async function loadExpense(scope: Scope, id: string, who: ExpenseAccess): Promise<ExpenseRow> {
  const row = await Expense.findOne({ _id: oid(id, 'Expense'), propertyId: scope.propertyId, ...(who.all ? {} : { submittedById: who.userId }) }).lean<ExpenseRow>();
  if (!row) throw notFound('Expense');
  return row;
}
export async function loadEditable(scope: Scope, id: string, who: ExpenseAccess): Promise<ExpenseRow> {
  const row = await loadExpense(scope, id, who);
  if (!editable(row, who)) throw forbidden(row.status === 'approved' ? 'An approved expense can only be changed by someone who may approve expenses' : undefined);
  return row;
}

type Checked = ReturnType<typeof expenseSchema.parse>;

/** The checks that need the database, and the values to store. `before`: the expense being changed. */
async function resolve(scope: Scope, property: PropertyInfo, input: Checked, before?: ExpenseRow) {
  const latest = property.day.date > property.day.calendarDay ? property.day.date : property.day.calendarDay;
  const paid = input.paid ? { paid: true, method: input.method, paidOn: input.paidOn } : { paid: false, method: null, paidOn: null };
  const problems: Record<string, string> = {};
  if (input.date > latest) problems.date = 'This day is still to come';
  if (paid.paidOn && paid.paidOn > latest) problems.paidOn = 'This day is still to come';
  const [category, vendor] = await Promise.all([
    ExpenseCategory.findOne({ _id: input.categoryId, propertyId: scope.propertyId }).lean<CategoryRow>(),
    input.vendorId ? Vendor.findOne({ _id: input.vendorId, propertyId: scope.propertyId }).lean<Row<VendorDoc>>() : null,
  ]);
  // One that was switched off stays on the expenses that have it.
  if (!category || (!category.active && String(before?.categoryId) !== input.categoryId)) problems.categoryId = 'Choose a category';
  if (input.vendorId && (!vendor || (!vendor.active && String(before?.vendorId) !== input.vendorId))) problems.vendorId = 'Choose a vendor';
  if (Object.keys(problems).length > 0) throw invalid(problems);

  const cash = (e: { paid: boolean; method: string | null; paidOn: string | null; amount: number }) => (e.paid && e.method === 'petty_cash' ? `${e.paidOn}:${e.amount}` : '');
  const next = { ...paid, amount: input.amount };
  if (!before || cash(before) !== cash(next) || before.status === 'rejected') {
    if (before && cash(before) && before.status !== 'rejected') await assertPettyCashDay(scope, before.paidOn!);
    if (cash(next)) await assertPettyCashDay(scope, paid.paidOn!);
  }
  return {
    date: input.date,
    categoryId: category!._id,
    vendorId: vendor?._id ?? null,
    amount: input.amount,
    vat: input.vat,
    vatRecoverable: input.vat > 0 && input.vatRecoverable,
    cost: expenseCost(input),
    notes: input.notes,
    ...paid,
  };
}

/** Below the limit an expense approves itself; the others wait for a person. */
const submitted = (needs: boolean, at: Date) =>
  needs
    ? { status: 'pending' as const, autoApproved: false, decidedBy: '', decidedById: null, decidedAt: null, rejectReason: '' }
    : { status: 'approved' as const, autoApproved: true, decidedBy: '', decidedById: null, decidedAt: at, rejectReason: '' };

export const auditExpense = (scope: Scope, id: Types.ObjectId, action: string, changes: { field: string; from: unknown; to: unknown }[]): Promise<void> =>
  writeAudit({ action: `expense.${action}`, entity: 'expense', entityId: String(id), propertyId: String(scope.propertyId), changes: changes as never });

export async function createExpense(scope: Scope, property: PropertyInfo, input: Checked): Promise<ExpenseRow> {
  const values = await resolve(scope, property, input);
  const at = new Date();
  const [threshold, { by, userId }] = await Promise.all([approvalThreshold(scope), actor()]);
  const year = values.date.slice(0, 4);
  const number = `${property.code}-E-${year}-${String(await nextSequence(scope, `expense:${year}`)).padStart(5, '0')}`;
  const doc = await Expense.create({ ...scope, ...values, number, submittedBy: by, submittedById: userId, submittedAt: at, ...submitted(needsApproval(values.amount, threshold), at) });
  await auditExpense(scope, doc._id, 'submit', [
    { field: 'number', from: null, to: number },
    { field: 'amount', from: null, to: values.amount },
    { field: 'status', from: null, to: doc.status },
    ...(doc.autoApproved ? [{ field: 'approved automatically below', from: null, to: threshold }] : []),
  ]);
  return doc.toObject() as unknown as ExpenseRow;
}

const AUDITED = ['date', 'categoryId', 'vendorId', 'amount', 'vat', 'vatRecoverable', 'paid', 'method', 'paidOn', 'notes', 'status'] as const;

/**
 * Changes an expense. One that is waiting or was rejected is handed in again and checked against the limit. An approved
 * one can only be changed by people who approve, so it stays approved, in their name; unless they raise their own above
 * the limit, which needs another approver again.
 */
export async function updateExpense(scope: Scope, property: PropertyInfo, before: ExpenseRow, { updatedAt, ...change }: UpdateExpenseInput, who: ExpenseAccess): Promise<ExpenseRow> {
  const current: ExpenseInput = { date: before.date, categoryId: String(before.categoryId), vendorId: before.vendorId ? String(before.vendorId) : null, amount: before.amount, vat: before.vat, vatRecoverable: before.vatRecoverable, paid: before.paid, method: before.method, paidOn: before.paidOn, notes: before.notes };
  const values = await resolve(scope, property, expenseSchema.parse({ ...current, ...change }), before);
  const at = new Date();
  const threshold = await approvalThreshold(scope);
  const { by, userId } = await actor();
  const raised = values.amount > before.amount && needsApproval(values.amount, threshold);
  const status =
    before.status !== 'approved' || (raised && needsOther(before, who))
      ? { ...submitted(needsApproval(values.amount, threshold), at), submittedAt: at }
      : raised
        ? { autoApproved: false, decidedBy: by, decidedById: userId, decidedAt: at }
        : {};
  const row = await Expense.findOneAndUpdate({ _id: before._id, updatedAt: new Date(updatedAt), status: before.status }, { $set: { ...values, ...status } }, { returnDocument: 'after' }).lean<ExpenseRow>();
  if (!row) throw conflict(CHANGED);
  const plain = (e: ExpenseRow) => ({ ...e, categoryId: String(e.categoryId), vendorId: e.vendorId ? String(e.vendorId) : null });
  await auditExpense(scope, row._id, 'update', diffChanges(plain(before), plain(row), AUDITED));
  return row;
}

export async function decideExpense(scope: Scope, before: ExpenseRow, input: DecideExpenseInput, who: ExpenseAccess): Promise<ExpenseRow> {
  if (before.status !== 'pending') throw conflict('This expense has already been decided');
  if (input.decision === 'approve' && needsOther(before, who)) throw forbidden('Another approver has to approve an expense you handed in yourself');
  const { by, userId } = await actor();
  const reason = input.decision === 'reject' ? input.reason : '';
  const status = input.decision === 'approve' ? ('approved' as const) : ('rejected' as const);
  const row = await Expense.findOneAndUpdate(
    { _id: before._id, status: 'pending', updatedAt: new Date(input.updatedAt) },
    { $set: { status, autoApproved: false, decidedBy: by, decidedById: userId, decidedAt: new Date(), rejectReason: reason } },
    { returnDocument: 'after' },
  ).lean<ExpenseRow>();
  if (!row) throw conflict(CHANGED);
  await auditExpense(scope, row._id, input.decision, [{ field: 'status', from: 'pending', to: status }, { field: 'amount', from: null, to: row.amount }, ...(reason ? [{ field: 'reason', from: null, to: reason }] : [])]);
  return row;
}

export async function deleteExpense(scope: Scope, before: ExpenseRow): Promise<void> {
  if (before.paid && before.method === 'petty_cash' && before.status !== 'rejected') await assertPettyCashDay(scope, before.paidOn!);
  const { userId } = await actor();
  const gone = await Expense.updateOne({ _id: before._id, updatedAt: before.updatedAt }, { $set: { deletedAt: new Date(), deletedBy: userId } });
  if (gone.matchedCount === 0) throw conflict(CHANGED);
  await auditExpense(scope, before._id, 'delete', [{ field: 'number', from: before.number, to: null }, { field: 'amount', from: before.amount, to: null }]);
}

// ---------------------------------------------------------------------------
// Lists and totals
// ---------------------------------------------------------------------------

export interface ExpenseQuery {
  from: string;
  to: string;
  categoryId: string;
  vendorId: string;
  status: '' | ExpenseDoc['status'];
  paid: '' | 'true' | 'false';
  q: string;
}

export async function expenseFilter(scope: Scope, query: ExpenseQuery, who: ExpenseAccess): Promise<QueryFilter<ExpenseDoc>> {
  const and: Record<string, unknown>[] = [{ propertyId: scope.propertyId }];
  if (!who.all) and.push({ submittedById: who.userId });
  if (query.from) and.push({ date: { $gte: query.from } });
  if (query.to) and.push({ date: { $lte: query.to } });
  if (query.categoryId) {
    const id = oid(query.categoryId, 'Category');
    const children = await ExpenseCategory.find({ propertyId: scope.propertyId, parentId: id }).select('_id').lean<{ _id: Types.ObjectId }[]>();
    and.push({ categoryId: { $in: [id, ...children.map((c) => c._id)] } });
  }
  if (query.vendorId) and.push({ vendorId: oid(query.vendorId, 'Vendor') });
  if (query.status) and.push({ status: query.status });
  if (query.paid) and.push({ paid: query.paid === 'true' });
  if (query.q) {
    const rx = new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const vendors = await Vendor.find({ propertyId: scope.propertyId, name: rx }).select('_id').lean<{ _id: Types.ObjectId }[]>();
    and.push({ $or: [{ number: rx }, { notes: rx }, { vendorId: { $in: vendors.map((v) => v._id) } }] });
  }
  return { $and: and } as QueryFilter<ExpenseDoc>;
}

export async function summarize(scope: Scope, query: ExpenseQuery, who: ExpenseAccess): Promise<ExpenseSummary> {
  const where = await expenseFilter(scope, query, who);
  const [groups, categories] = await Promise.all([
    Expense.aggregate<{ _id: Types.ObjectId; count: number; amount: number; cost: number; unpaid: number }>([
      { $match: query.status ? where : { $and: [where, { status: { $ne: 'rejected' } }] } },
      { $group: { _id: '$categoryId', count: { $sum: 1 }, amount: { $sum: '$amount' }, cost: { $sum: '$cost' }, unpaid: { $sum: { $cond: ['$paid', 0, '$amount'] } } } },
    ]),
    ExpenseCategory.find({ propertyId: scope.propertyId }).select('name parentId').lean<CategoryRow[]>(),
  ]);
  const byId = new Map(categories.map((c) => [String(c._id), c]));
  const rows = new Map<string, ExpenseSummary['byCategory'][number]>();
  for (const g of groups) {
    const own = byId.get(String(g._id));
    const mainId = String(own?.parentId ?? g._id);
    const main = rows.get(mainId) ?? { categoryId: mainId, name: byId.get(mainId)?.name ?? '', cost: 0, count: 0, children: [] };
    rows.set(mainId, main);
    main.cost += g.cost;
    main.count += g.count;
    if (own?.parentId) main.children.push({ categoryId: String(g._id), name: own.name, cost: g.cost, count: g.count });
  }
  const largest = (a: { cost: number }, b: { cost: number }) => b.cost - a.cost;
  for (const r of rows.values()) r.children.sort(largest);
  const add = (k: 'count' | 'amount' | 'cost' | 'unpaid') => groups.reduce((s, g) => s + g[k], 0);
  return { count: add('count'), amount: add('amount'), recoverableVat: add('amount') - add('cost'), cost: add('cost'), unpaid: add('unpaid'), byCategory: [...rows.values()].sort(largest) };
}

/** Approved cost per day of a period, both days included: the figure of the dashboard, the overview and, later, the profit and loss report. */
export async function costPerDay(propertyId: Types.ObjectId, from: string, to: string): Promise<{ date: string; cost: number }[]> {
  const rows = await Expense.aggregate<{ _id: string; cost: number }>([{ $match: { propertyId, status: 'approved', date: { $gte: from, $lte: to } } }, { $group: { _id: '$date', cost: { $sum: '$cost' } } }]);
  return rows.map((r) => ({ date: r._id, cost: r.cost }));
}

/** Expenses the caller can approve. `notBy`: leaves out what this person handed in. */
export const pendingCount = (propertyId: Types.ObjectId, notBy: Types.ObjectId | null): Promise<number> => Expense.countDocuments({ propertyId, status: 'pending', ...(notBy ? { submittedById: { $ne: notBy } } : {}) }).then((n) => n);

/** Budget against approved cost of a month. A main category without a budget of its own is measured against its sub-categories'. */
export async function budgetReport(scope: Scope, month: string): Promise<BudgetReport> {
  const [categories, spent] = await Promise.all([
    loadCategories(scope),
    Expense.aggregate<{ _id: { category: Types.ObjectId; status: string }; cost: number }>([
      { $match: { propertyId: scope.propertyId, status: { $ne: 'rejected' }, date: { $gte: `${month}-01`, $lte: lastDayOf(month) } } },
      { $group: { _id: { category: '$categoryId', status: '$status' }, cost: { $sum: '$cost' } } },
    ]),
  ]);
  const cost = (id: Types.ObjectId, status: string) => spent.find((s) => String(s._id.category) === String(id) && s._id.status === status)?.cost ?? 0;
  const line = (c: CategoryRow): BudgetLine => {
    const ownBudget = budgetFor(c.budgets, month);
    return { categoryId: String(c._id), name: c.name, active: c.active, ownBudget, budget: ownBudget, actual: cost(c._id, 'approved'), pending: cost(c._id, 'pending') };
  };
  // A category that was switched off stays in the months it was used.
  const shown = (l: BudgetLine) => l.active || l.actual > 0 || l.pending > 0;
  const sum = (rows: BudgetLine[], k: 'actual' | 'pending') => rows.reduce((s, r) => s + r[k], 0);
  const rows = categories
    .filter((c) => !c.parentId)
    .map((c) => {
      const main = line(c);
      const children = categories.filter((x) => String(x.parentId) === String(c._id)).map(line).filter(shown);
      const budgets = children.flatMap((x) => (x.ownBudget === null ? [] : [x.ownBudget]));
      return { ...main, children, budget: main.ownBudget ?? (budgets.length > 0 ? budgets.reduce((s, b) => s + b, 0) : null), actual: main.actual + sum(children, 'actual'), pending: main.pending + sum(children, 'pending') };
    })
    .filter((r) => shown(r) || r.children.length > 0);
  return {
    month,
    rows,
    totals: { budget: rows.reduce((s, r) => s + (r.budget ?? 0), 0), actual: sum(rows, 'actual'), pending: sum(rows, 'pending'), unbudgeted: rows.filter((r) => r.budget === null).reduce((s, r) => s + r.actual, 0) },
  };
}
