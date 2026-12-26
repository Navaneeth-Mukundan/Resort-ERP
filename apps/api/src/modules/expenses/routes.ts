import { Types } from 'mongoose';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  EXPENSE_STATUSES,
  MAX_RECEIPTS,
  decideExpenseSchema,
  expenseCategorySchema,
  expenseSchema,
  expenseSettingsSchema,
  monthOf,
  monthSchema,
  pettyCashOpeningSchema,
  pettyCashTopUpSchema,
  reconcilePettyCashSchema,
  reopenPettyCashSchema,
  setBudgetSchema,
  updateExpenseCategorySchema,
  updateExpenseSchema,
  vendorSchema,
} from '@resort/shared';
import type { ExpenseSettings, Permission } from '@resort/shared';
import { hasPermission } from '../../auth/access';
import { ok } from '../../core/envelope';
import { conflict, forbidden, invalid, notFound } from '../../core/errors';
import { parseListQuery } from '../../core/list';
import { requireOrgContext } from '../../tenancy/context';
import { diffChanges, writeAudit } from '../audit/service';
import { scopeOf } from '../bookings/routes';
import { isDuplicateKey } from '../bookings/service';
import type { PropertyInfo, Scope } from '../bookings/service';
import { FileDoc } from '../files/model';
import { receiveUpload } from '../files/upload';
import { Property } from '../identity/models';
import { notify } from '../notifications/service';
import { Expense, ExpenseCategory, Vendor } from './models';
import type { VendorDoc } from './models';
import { openPettyCash, pettyCashBook, reconcilePettyCash, removeEntry, reopenPettyCash, topUpPettyCash } from './petty-cash';
import { approvalThreshold, auditExpense, budgetReport, createExpense, decideExpense, deleteExpense, expenseFilter, loadCategories, loadEditable, loadExpense, oid, summarize, toCategory, toExpenses, toVendor, updateExpense } from './service';
import type { CategoryRow, ExpenseAccess, ExpenseRow } from './service';

type P = { Params: { propertyId: string } };
type PE = { Params: { propertyId: string; id: string } };
type PF = { Params: { propertyId: string; id: string; fileId: string } };

const dayParam = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).default('');
const filters = z.object({
  from: dayParam,
  to: dayParam,
  categoryId: z.string().default(''),
  vendorId: z.string().default(''),
  status: z.union([z.literal(''), z.enum(EXPENSE_STATUSES)]).default(''),
  paid: z.enum(['', 'true', 'false']).default(''),
  q: z.string().trim().max(100).default(''),
});
const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

export function expenseRoutes(app: FastifyInstance): void {
  const base = '/api/v1/properties/:propertyId';
  const one = `${base}/expenses/:id`;

  /** Routes for everyone who has to do with expenses: people who see all of them, and people who only hand theirs in. */
  const expensePeople = { config: { permission: 'properties.view' as const } };
  const approvers = { config: { permission: 'expenses.approve' as const } };

  async function enter(request: FastifyRequest<P> | FastifyRequest<PE> | FastifyRequest<PF>): Promise<{ scope: Scope; property: PropertyInfo; who: ExpenseAccess }> {
    const { propertyId } = request.params;
    const can = (p: Permission) => Boolean(request.auth && hasPermission(request.auth, p, propertyId));
    const who = { userId: new Types.ObjectId(requireOrgContext().userId!), all: can('expenses.view'), create: can('expenses.create'), approve: can('expenses.approve'), override: can('expenses.override') };
    if (!who.all && !who.create) throw forbidden();
    return { ...(await scopeOf(propertyId)), who };
  }
  const answer = async (scope: Scope, row: ExpenseRow, who: ExpenseAccess) => ok((await toExpenses(app, scope, [row], who))[0]);
  const audit = (scope: Scope, entity: string, action: string, id: unknown, changes: ReturnType<typeof diffChanges>) => writeAudit({ action: `${entity}.${action}`, entity, entityId: String(id), propertyId: String(scope.propertyId), changes });

  const tellApprovers = async (scope: Scope, e: ExpenseRow): Promise<void> => {
    if (e.status !== 'pending') return;
    const category = await ExpenseCategory.findOne({ _id: e.categoryId }).select('name').lean<{ name: string }>();
    await notify(app, { ...scope, kind: 'expense_approval', key: `expense:${String(e._id)}:${e.submittedAt.toISOString()}`, path: `expenses?expense=${String(e._id)}`, data: { number: e.number, by: e.submittedBy, amount: e.amount, category: category?.name ?? '' }, except: String(e.submittedById) });
  };

  // ---- Expenses ----------------------------------------------------------------------------------------------------

  app.get<P>(`${base}/expenses`, expensePeople, async (request) => {
    const { scope, who } = await enter(request);
    const { page, pageSize, sort, ...query } = request.query as Record<string, unknown>;
    const parsed = parseListQuery({ page, pageSize, sort }, { sortable: ['date', 'amount', 'number'], filterable: {}, defaultSort: 'date:desc' });
    const where = await expenseFilter(scope, filters.parse(query), who);
    const [rows, total] = await Promise.all([Expense.find(where).sort(parsed.sort).skip(parsed.skip).limit(parsed.pageSize).lean<ExpenseRow[]>(), Expense.countDocuments(where)]);
    return ok(await toExpenses(app, scope, rows, who), { page: parsed.page, pageSize: parsed.pageSize, total });
  });

  app.get<P>(`${base}/expenses/summary`, expensePeople, async (request) => {
    const { scope, who } = await enter(request);
    return ok(await summarize(scope, filters.parse(request.query), who));
  });

  app.post<P>(`${base}/expenses`, { config: { permission: 'expenses.create' } }, async (request, reply) => {
    const { scope, property, who } = await enter(request);
    const row = await createExpense(scope, property, expenseSchema.parse(request.body));
    await tellApprovers(scope, row);
    return reply.status(201).send(await answer(scope, row, who));
  });

  app.get<PE>(one, expensePeople, async (request) => {
    const { scope, who } = await enter(request);
    return answer(scope, await loadExpense(scope, request.params.id, who), who);
  });

  app.patch<PE>(one, { config: { permission: 'expenses.create' } }, async (request) => {
    const { scope, property, who } = await enter(request);
    const before = await loadEditable(scope, request.params.id, who);
    const row = await updateExpense(scope, property, before, updateExpenseSchema.parse(request.body), who);
    // Handed in again. A change of one that already waits is not told twice.
    if (before.status !== 'pending') await tellApprovers(scope, row);
    return answer(scope, row, who);
  });

  app.delete<PE>(one, { config: { permission: 'expenses.create' } }, async (request) => {
    const { scope, who } = await enter(request);
    await deleteExpense(scope, await loadEditable(scope, request.params.id, who));
    return ok({ deleted: true });
  });

  app.post<PE>(`${one}/decision`, approvers, async (request) => {
    const { scope, who } = await enter(request);
    const body = decideExpenseSchema.parse(request.body);
    return answer(scope, await decideExpense(scope, await loadExpense(scope, request.params.id, who), body, who), who);
  });

  app.post<PE>(`${one}/receipts`, { config: { permission: 'expenses.create' } }, async (request, reply) => {
    const { scope, who } = await enter(request);
    const before = await loadEditable(scope, request.params.id, who);
    const full = conflict(`An expense can have up to ${MAX_RECEIPTS} receipts`);
    if (before.receiptIds.length >= MAX_RECEIPTS) throw full;
    const file = await receiveUpload(app, request, { propertyId: String(scope.propertyId), mimeTypes: RECEIPT_TYPES, auditAction: 'expense.receipt', restricted: true });
    // Checked again by the write, so two uploads at once cannot pass the limit. Not a change of the expense: `updatedAt` stays.
    const row = await Expense.findOneAndUpdate({ _id: before._id, [`receiptIds.${MAX_RECEIPTS - 1}`]: { $exists: false } }, { $push: { receiptIds: file._id } }, { returnDocument: 'after', timestamps: false }).lean<ExpenseRow>();
    if (!row) throw full;
    await auditExpense(scope, row._id, 'receipt_add', [{ field: 'receipt', from: null, to: file.name }]);
    return reply.status(201).send(await answer(scope, row, who));
  });

  app.delete<PF>(`${one}/receipts/:fileId`, { config: { permission: 'expenses.create' } }, async (request) => {
    const { scope, who } = await enter(request);
    const before = await loadEditable(scope, request.params.id, who);
    const fileId = oid(request.params.fileId, 'Receipt');
    if (!before.receiptIds.some((id) => String(id) === String(fileId))) throw notFound('Receipt');
    const row = await Expense.findOneAndUpdate({ _id: before._id }, { $pull: { receiptIds: fileId } }, { returnDocument: 'after', timestamps: false }).lean<ExpenseRow>();
    if (!row) throw notFound('Expense');
    const file = await FileDoc.findOneAndUpdate({ _id: fileId }, { $set: { deletedAt: new Date() } }).select('name').lean<{ name: string }>();
    await auditExpense(scope, row._id, 'receipt_remove', [{ field: 'receipt', from: file?.name ?? String(fileId), to: null }]);
    return answer(scope, row, who);
  });

  app.get<P>(`${base}/expense-settings`, expensePeople, async (request) => {
    const { scope } = await enter(request);
    const body: ExpenseSettings = { approvalThreshold: await approvalThreshold(scope) };
    return ok(body);
  });

  app.put<P>(`${base}/expense-settings`, { config: { permission: 'settings.manage' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const body = expenseSettingsSchema.parse(request.body);
    const before = await approvalThreshold(scope);
    await Property.updateOne({ _id: scope.propertyId }, { $set: { 'expenseSettings.approvalThreshold': body.approvalThreshold } });
    await audit(scope, 'property', 'expense_settings', scope.propertyId, diffChanges({ approvalThreshold: before }, body));
    return ok(body);
  });

  // ---- Categories and budgets --------------------------------------------------------------------------------------

  const loadCategory = async (scope: Scope, id: string): Promise<CategoryRow> => {
    const row = await ExpenseCategory.findOne({ _id: oid(id, 'Category'), propertyId: scope.propertyId }).lean<CategoryRow>();
    if (!row) throw notFound('Category');
    return row;
  };
  const taken = (e: unknown): never => {
    if (isDuplicateKey(e)) throw invalid({ name: 'This name is already used' });
    throw e;
  };

  app.get<P>(`${base}/expense-categories`, expensePeople, async (request) => {
    const { scope } = await enter(request);
    return ok((await loadCategories(scope)).map(toCategory));
  });

  app.post<P>(`${base}/expense-categories`, approvers, async (request, reply) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const body = expenseCategorySchema.parse(request.body);
    await loadCategories(scope); // the standard list comes first
    if (body.parentId && (await loadCategory(scope, body.parentId)).parentId) throw invalid({ parentId: 'A sub-category cannot have sub-categories' });
    const row = await ExpenseCategory.create({ ...scope, ...body }).catch(taken);
    await audit(scope, 'expense_category', 'create', row._id, [{ field: 'name', from: null, to: body.name }]);
    return reply.status(201).send(ok(toCategory(row.toObject() as unknown as CategoryRow)));
  });

  app.patch<PE>(`${base}/expense-categories/:id`, approvers, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const before = await loadCategory(scope, request.params.id);
    const body = updateExpenseCategorySchema.parse(request.body);
    const row = await ExpenseCategory.findOneAndUpdate({ _id: before._id }, { $set: body }, { returnDocument: 'after' }).lean<CategoryRow>().catch(taken);
    await audit(scope, 'expense_category', 'update', before._id, diffChanges({ ...before }, { ...before, ...body }, ['name', 'active']));
    return ok(toCategory(row!));
  });

  // Only one nobody ever used: the others are switched off, so old expenses keep their category.
  app.delete<PE>(`${base}/expense-categories/:id`, approvers, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const row = await loadCategory(scope, request.params.id);
    const used = (await Expense.exists({ propertyId: scope.propertyId, categoryId: row._id })) ?? (await ExpenseCategory.exists({ parentId: row._id })) ?? (await Vendor.exists({ categoryId: row._id }));
    if (used) throw conflict('This category is in use. Switch it off instead.');
    await ExpenseCategory.deleteOne({ _id: row._id });
    await audit(scope, 'expense_category', 'delete', row._id, [{ field: 'name', from: row.name, to: null }]);
    return ok({ deleted: true });
  });

  app.put<PE>(`${base}/expense-categories/:id/budget`, approvers, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const before = await loadCategory(scope, request.params.id);
    const { from, amount } = setBudgetSchema.parse(request.body);
    const budgets = [...before.budgets.filter((b) => b.from !== from), { from, amount }].sort((a, b) => a.from.localeCompare(b.from));
    const row = await ExpenseCategory.findOneAndUpdate({ _id: before._id }, { $set: { budgets } }, { returnDocument: 'after' }).lean<CategoryRow>();
    await audit(scope, 'expense_category', 'budget', before._id, [{ field: `budget from ${from}`, from: before.budgets.find((b) => b.from === from)?.amount ?? null, to: amount }]);
    return ok(toCategory(row!));
  });

  app.get<P>(`${base}/reports/budget`, { config: { permission: 'expenses.view' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    return ok(await budgetReport(scope, monthParam(request.query, property)));
  });

  // ---- Vendors -----------------------------------------------------------------------------------------------------

  app.get<P>(`${base}/vendors`, expensePeople, async (request) => {
    const { scope, who } = await enter(request);
    const rows = await Vendor.find({ propertyId: scope.propertyId }).collation({ locale: 'en' }).sort({ name: 1 }).lean<(VendorDoc & { _id: Types.ObjectId })[]>();
    return ok(rows.map((v) => toVendor(v, who.all)));
  });

  const checkVendor = async (scope: Scope, body: unknown) => {
    const v = vendorSchema.parse(body);
    if (v.categoryId && !(await ExpenseCategory.exists({ _id: v.categoryId, propertyId: scope.propertyId }))) throw invalid({ categoryId: 'Choose a category' });
    return v;
  };

  app.post<P>(`${base}/vendors`, approvers, async (request, reply) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const row = await Vendor.create({ ...scope, ...(await checkVendor(scope, request.body)) }).catch(taken);
    await audit(scope, 'vendor', 'create', row._id, [{ field: 'name', from: null, to: row.name }]);
    return reply.status(201).send(ok(toVendor(row.toObject() as never, true)));
  });

  app.put<PE>(`${base}/vendors/:id`, approvers, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const before = await Vendor.findOne({ _id: oid(request.params.id, 'Vendor'), propertyId: scope.propertyId }).lean<VendorDoc & { _id: Types.ObjectId }>();
    if (!before) throw notFound('Vendor');
    const body = await checkVendor(scope, request.body);
    const row = await Vendor.findOneAndUpdate({ _id: before._id }, { $set: body }, { returnDocument: 'after' }).lean<VendorDoc & { _id: Types.ObjectId }>().catch(taken);
    // Where the money goes: a changed account is on record.
    await audit(scope, 'vendor', 'update', before._id, diffChanges({ ...toVendor(before, true) }, { ...toVendor(row!, true) }));
    return ok(toVendor(row!, true));
  });

  // ---- Petty cash --------------------------------------------------------------------------------------------------

  const book = async (scope: Scope, property: PropertyInfo, month: string) => ok(await pettyCashBook(scope, month, property.day.date));
  const monthParam = (query: unknown, property: PropertyInfo): string => monthSchema.default(monthOf(property.day.date)).parse((query as { month?: string }).month || undefined);
  const notAhead = (property: PropertyInfo, day: string) => {
    if (day > property.day.date && day > property.day.calendarDay) throw invalid({ date: 'This day is still to come' });
  };

  app.get<P>(`${base}/petty-cash`, { config: { permission: 'expenses.view' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    return book(scope, property, monthParam(request.query, property));
  });

  app.post<P>(`${base}/petty-cash/opening`, approvers, async (request, reply) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const body = pettyCashOpeningSchema.parse(request.body);
    notAhead(property, body.date);
    await openPettyCash(scope, body);
    return reply.status(201).send(await book(scope, property, monthOf(body.date)));
  });

  app.post<P>(`${base}/petty-cash/top-ups`, approvers, async (request, reply) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const body = pettyCashTopUpSchema.parse(request.body);
    notAhead(property, body.date);
    await topUpPettyCash(scope, body);
    return reply.status(201).send(await book(scope, property, monthOf(body.date)));
  });

  app.delete<PE>(`${base}/petty-cash/entries/:id`, approvers, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    await removeEntry(scope, oid(request.params.id, 'Entry'));
    return book(scope, property, monthParam(request.query, property));
  });

  app.post<P>(`${base}/petty-cash/reconciliations`, approvers, async (request, reply) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const body = reconcilePettyCashSchema.parse(request.body);
    await reconcilePettyCash(scope, body, property.day.date);
    return reply.status(201).send(await book(scope, property, body.month));
  });

  app.post<P>(`${base}/petty-cash/reopen`, { config: { permission: 'expenses.override' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const body = reopenPettyCashSchema.parse(request.body);
    await reopenPettyCash(scope, body);
    return book(scope, property, body.month);
  });
}
