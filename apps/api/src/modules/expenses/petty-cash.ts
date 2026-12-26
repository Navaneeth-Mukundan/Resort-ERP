import type { Types } from 'mongoose';
import { addDays, lastDayOf } from '@resort/shared';
import type { PettyCashBook, PettyCashEntry as EntryRecord, PettyCashTopUpInput, ReconcilePettyCashInput, ReopenPettyCashInput } from '@resort/shared';
import { conflict, notFound } from '../../core/errors';
import { writeAudit } from '../audit/service';
import { actor, isDuplicateKey } from '../bookings/service';
import type { Scope } from '../bookings/service';
import { Expense, ExpenseCategory, PettyCashEntry, PettyCashMonth, Vendor } from './models';
import type { ExpenseDoc, PettyCashEntryDoc, PettyCashMonthDoc } from './models';

type Row<T> = T & { _id: Types.ObjectId };

export const lastReconciled = (scope: Scope, before?: string) =>
  PettyCashMonth.findOne({ propertyId: scope.propertyId, ...(before ? { month: { $lt: before } } : {}) }).sort({ month: -1 }).lean<Row<PettyCashMonthDoc>>();

/** The last day closed by a reconciliation. */
export const lockedThrough = async (scope: Scope): Promise<string | null> => {
  const last = await lastReconciled(scope);
  return last ? lastDayOf(last.month) : null;
};

const opening = (scope: Scope) => PettyCashEntry.findOne({ propertyId: scope.propertyId, kind: 'opening' }).lean<Row<PettyCashEntryDoc>>();
/** Money that left the box: rejected expenses are left out, because the money has to be put back. */
const spent = (scope: Scope, days: object) => ({ propertyId: scope.propertyId, method: 'petty_cash' as const, paid: true, status: { $ne: 'rejected' as const }, paidOn: days });

/** Refuses a petty cash payment on a day the book does not cover or that is already reconciled. */
export async function assertPettyCashDay(scope: Scope, day: string): Promise<void> {
  const [first, locked] = await Promise.all([opening(scope), lockedThrough(scope)]);
  if (!first) throw conflict('Set the opening balance of the petty cash first');
  if (day < first.date) throw conflict('The petty cash book starts after this day');
  if (locked && day <= locked) throw conflict('The petty cash of this month is already reconciled');
}

/** What the box holds at the end of `day`: the last count before it, or the opening, plus everything since. */
async function balanceAt(scope: Scope, day: string): Promise<number> {
  const base = await lastReconciled(scope, addDays(day, 1).slice(0, 7));
  const range = { ...(base ? { $gt: lastDayOf(base.month) } : {}), $lte: day };
  const sum = [{ $group: { _id: null, n: { $sum: '$amount' } } }];
  const [put, out] = await Promise.all([
    PettyCashEntry.aggregate<{ n: number }>([{ $match: { propertyId: scope.propertyId, date: range } }, ...sum]),
    Expense.aggregate<{ n: number }>([{ $match: spent(scope, range) }, ...sum]),
  ]);
  return (base?.counted ?? 0) + (put[0]?.n ?? 0) - (out[0]?.n ?? 0);
}

/** One month of the petty cash book with a running balance. */
export async function pettyCashBook(scope: Scope, month: string, today: string): Promise<PettyCashBook> {
  const [from, to] = [`${month}-01`, lastDayOf(month)];
  const range = { $gte: from, $lte: to };
  const [first, locked, done, start, balance, put, out] = await Promise.all([
    opening(scope),
    lockedThrough(scope),
    PettyCashMonth.findOne({ propertyId: scope.propertyId, month }).lean<Row<PettyCashMonthDoc>>(),
    balanceAt(scope, addDays(from, -1)),
    balanceAt(scope, '9999-12-30'),
    PettyCashEntry.find({ propertyId: scope.propertyId, date: range }).lean<Row<PettyCashEntryDoc>[]>(),
    Expense.find(spent(scope, range)).lean<Row<ExpenseDoc>[]>(),
  ]);
  const [categories, vendors] = await Promise.all([
    ExpenseCategory.find({ _id: { $in: out.map((e) => e.categoryId) } }).select('name').lean<Row<{ name: string }>[]>(),
    Vendor.find({ _id: { $in: out.flatMap((e) => (e.vendorId ? [e.vendorId] : [])) } }).select('name').lean<Row<{ name: string }>[]>(),
  ]);
  const names = new Map([...categories, ...vendors].map((r) => [String(r._id), r.name]));
  const isOpen = (day: string) => !locked || day > locked;
  const order = { opening: 0, top_up: 1, expense: 2, difference: 3 };
  const rows: (Omit<EntryRecord, 'balance'> & { at: number })[] = [
    ...put.map((p) => ({ id: String(p._id), kind: p.kind, date: p.date, number: '', text: p.notes, by: p.by, amount: p.amount, pending: false, removable: isOpen(p.date), at: +p.createdAt })),
    ...out.map((e) => ({ id: String(e._id), kind: 'expense' as const, date: e.paidOn!, number: e.number, text: names.get(String(e.vendorId ?? e.categoryId)) ?? '', by: e.submittedBy, amount: -e.amount, pending: e.status === 'pending', removable: false, at: +e.createdAt })),
  ].sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind] || a.at - b.at);
  if (done && done.counted !== done.expected) rows.push({ id: String(done._id), kind: 'difference', date: to, number: '', text: done.notes, by: done.by, amount: done.counted - done.expected, pending: false, removable: false, at: 0 });
  let running = start;
  const entries = rows.map(({ id, kind, date, number, text, by, amount, pending, removable }) => ({ id, kind, date, number, text, by, amount, pending, removable, balance: (running += amount) }));
  const pendingBefore = done ? 0 : await Expense.countDocuments({ ...spent(scope, { $lte: to }), status: 'pending' });
  return {
    month,
    started: Boolean(first),
    openedOn: first?.date ?? null,
    opening: start,
    entries,
    in: entries.reduce((s, e) => s + Math.max(0, e.amount), 0),
    out: entries.reduce((s, e) => s - Math.min(0, e.amount), 0),
    closing: running,
    balance,
    lockedThrough: locked,
    reconciliation: done ? { month, expected: done.expected, counted: done.counted, notes: done.notes, by: done.by, at: done.createdAt.toISOString() } : null,
    blocked: done ? null : !first || first.date > to ? 'not_started' : !isOpen(to) ? 'closed' : today < to ? 'not_over' : pendingBefore > 0 ? 'pending_expenses' : null,
  };
}

const audit = (scope: Scope, action: string, id: Types.ObjectId, changes: { field: string; from: string | number | null; to: string | number | null }[]) =>
  writeAudit({ action: `petty_cash.${action}`, entity: 'petty_cash', entityId: String(id), propertyId: String(scope.propertyId), changes });

export async function openPettyCash(scope: Scope, input: { date: string; amount: number }): Promise<void> {
  try {
    const row = await PettyCashEntry.create({ ...scope, ...input, kind: 'opening', by: (await actor()).by });
    await audit(scope, 'open', row._id, [{ field: 'opening balance', from: null, to: input.amount }, { field: 'date', from: null, to: input.date }]);
  } catch (e) {
    if (isDuplicateKey(e)) throw conflict('The petty cash already has an opening balance');
    throw e;
  }
}

export async function topUpPettyCash(scope: Scope, input: PettyCashTopUpInput): Promise<void> {
  await assertPettyCashDay(scope, input.date);
  const row = await PettyCashEntry.create({ ...scope, ...input, kind: 'top_up', by: (await actor()).by });
  await audit(scope, 'top_up', row._id, [{ field: 'amount', from: null, to: input.amount }, { field: 'date', from: null, to: input.date }]);
}

/** Takes back a top-up, or an opening balance nothing was built on, that was entered by mistake. */
export async function removeEntry(scope: Scope, id: Types.ObjectId): Promise<void> {
  const row = await PettyCashEntry.findOne({ _id: id, propertyId: scope.propertyId }).lean<Row<PettyCashEntryDoc>>();
  if (!row) throw notFound('Entry');
  await assertPettyCashDay(scope, row.date);
  if (row.kind === 'opening') {
    const used = (await PettyCashEntry.exists({ propertyId: scope.propertyId, kind: 'top_up' })) ?? (await Expense.exists({ propertyId: scope.propertyId, method: 'petty_cash', paid: true }));
    if (used) throw conflict('The opening balance is already in use');
  }
  await PettyCashEntry.deleteOne({ _id: row._id });
  await audit(scope, 'remove', row._id, [{ field: 'amount', from: row.amount, to: null }, { field: 'date', from: row.date, to: null }]);
}

/** Closes a month with the cash that was counted. A difference is booked on its last day, so the next month opens with what is really in the box. */
export async function reconcilePettyCash(scope: Scope, input: Required<ReconcilePettyCashInput>, today: string): Promise<void> {
  const book = await pettyCashBook(scope, input.month, today);
  if (book.reconciliation || book.blocked === 'closed') throw conflict('This month is already reconciled');
  if (book.blocked === 'not_started') throw conflict('The petty cash had not been opened in this month');
  if (book.blocked === 'not_over') throw conflict('The month is not over yet');
  if (book.blocked === 'pending_expenses') throw conflict('Approve or reject the petty cash expenses that are still waiting first');
  const changed = 'The petty cash book has changed since you counted. Look at it again.';
  if (book.closing !== input.expected) throw conflict(changed);
  let id: Types.ObjectId;
  try {
    id = (await PettyCashMonth.create({ ...scope, ...input, by: (await actor()).by }))._id;
  } catch (e) {
    if (isDuplicateKey(e)) throw conflict('This month is already reconciled');
    throw e;
  }
  // The month is closed from here on. Anything saved while it was being closed shows up now.
  const after = await pettyCashBook(scope, input.month, today);
  if (after.closing !== input.counted) {
    await PettyCashMonth.deleteOne({ _id: id });
    throw conflict(changed);
  }
  await audit(scope, 'reconcile', id, [
    { field: 'month', from: null, to: input.month },
    { field: 'expected', from: null, to: input.expected },
    { field: 'counted', from: null, to: input.counted },
    { field: 'difference', from: null, to: input.counted - input.expected },
  ]);
}

/** Takes back the latest reconciliation, so the month can be corrected and counted again. Later months build on its count, so they go first. */
export async function reopenPettyCash(scope: Scope, { month, reason }: ReopenPettyCashInput): Promise<void> {
  const last = await lastReconciled(scope);
  if (!last || last.month < month) throw conflict('This month is not reconciled');
  if (last.month !== month) throw conflict('A later month is reconciled. Reopen that one first.');
  const gone = await PettyCashMonth.deleteOne({ _id: last._id });
  if (gone.deletedCount === 0) throw conflict('This month is not reconciled');
  await audit(scope, 'reopen', last._id, [
    { field: 'month', from: month, to: null },
    { field: 'expected', from: last.expected, to: null },
    { field: 'counted', from: last.counted, to: null },
    { field: 'reconciled by', from: last.by, to: null },
    { field: 'reason', from: null, to: reason },
  ]);
}
