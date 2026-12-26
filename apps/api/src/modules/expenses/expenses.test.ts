import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, lastDayOf, monthOf } from '@resort/shared';
import type { BudgetReport, ExpenseCategoryRecord, ExpenseRecord, ExpenseSummary, PettyCashBook, VendorRecord } from '@resort/shared';
import { PNG_BYTES, connectTestDb, createOrg, createUserWithRole, disconnectDb, multipartBody, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { AuditLog } from '../audit/model';
import { todayInZone } from '../bookings/service';
import { Expense } from './models';

type User = { headers: { authorization: string } };
let ctx: Awaited<ReturnType<typeof testApp>>;
let owner: User;
let manager: User;
let desk: User;
let desk2: User;
let hr: User;
let other: User;
let orgId: string;
let count = 0;
const today = todayInZone('Asia/Dubai');
const thisMonth = monthOf(today);
const lastMonth = monthOf(addDays(`${thisMonth}-01`, -1));
const call = (user: User, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: user.headers, ...(payload === undefined ? {} : { payload: payload as object }) });
type Res = Awaited<ReturnType<typeof call>>;
const data = <T>(res: Res, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json().data;
};
const IBAN = 'AE070331234567890123456';

async function property() {
  count += 1;
  const id = data<{ id: string }>(await call(owner, 'POST', '/properties', { name: `Expenses ${count}` }), 201).id;
  const base = `/properties/${id}`;
  const categories = data<ExpenseCategoryRecord[]>(await call(owner, 'GET', `${base}/expense-categories`));
  const cat = (name: string) => categories.find((c) => c.name === name)!.id;
  const submit = (over: object = {}, user = owner) => call(user, 'POST', `${base}/expenses`, { date: today, categoryId: cat('Laundry'), amount: 10_000, ...over });
  return {
    id,
    base,
    categories,
    cat,
    submit,
    add: async (over: object = {}, user = owner) => data<ExpenseRecord>(await submit(over, user), 201),
    list: async (query = '', user = owner) => data<ExpenseRecord[]>(await call(user, 'GET', `${base}/expenses${query}`)),
    decide: (e: ExpenseRecord, body: object, user = owner) => call(user, 'POST', `${base}/expenses/${e.id}/decision`, { updatedAt: e.updatedAt, ...body }),
    patch: (e: ExpenseRecord, body: object, user = owner) => call(user, 'PATCH', `${base}/expenses/${e.id}`, { updatedAt: e.updatedAt, ...body }),
    cash: async (month = thisMonth) => data<PettyCashBook>(await call(owner, 'GET', `${base}/petty-cash?month=${month}`)),
  };
}

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  ({ orgId } = await createOrg('Expenses'));
  owner = await createUserWithRole(orgId, 'owner');
  manager = await createUserWithRole(orgId, 'general-manager');
  desk = await createUserWithRole(orgId, 'front-office');
  desk2 = await createUserWithRole(orgId, 'front-office');
  hr = await createUserWithRole(orgId, 'hr');
  other = await createUserWithRole((await createOrg('Expenses other')).orgId, 'owner');
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('approval', () => {
  it('approves an amount below the limit by itself and lets one at the limit wait', async () => {
    const p = await property();
    const small = await p.add({ amount: 99_999 }, desk);
    expect(small).toMatchObject({ status: 'approved', autoApproved: true, decidedBy: '' });
    expect(small.number).toMatch(/-E-\d{4}-00001$/);
    expect(await p.add({ amount: 100_000 }, desk)).toMatchObject({ status: 'pending', autoApproved: false, submittedBy: 'front-office user' });

    expect((await call(desk, 'PUT', `${p.base}/expense-settings`, { approvalThreshold: 0 })).statusCode).toBe(403);
    data(await call(owner, 'PUT', `${p.base}/expense-settings`, { approvalThreshold: 5_000 }));
    expect((await p.add({ amount: 5_000 })).status).toBe('pending');
    const q = await property();
    expect((await q.add({ amount: 5_000 })).status).toBe('approved'); // the limit belongs to one property
  });

  it('is decided once, by someone who may, on the version they saw, and is logged', async () => {
    const p = await property();
    const e = await p.add({ amount: 200_000 }, desk);
    expect((await p.decide(e, { decision: 'approve' }, desk)).statusCode).toBe(403);
    expect((await p.decide(e, { decision: 'approve' }, hr)).statusCode).toBe(403);
    expect((await p.decide(e, { decision: 'reject' }, manager)).statusCode).toBe(422); // needs a reason

    const raised = data<ExpenseRecord>(await p.patch(e, { amount: 900_000 }, desk));
    expect((await p.decide(e, { decision: 'approve' }, manager)).statusCode).toBe(409); // not the amount they looked at
    const [a, b] = await Promise.all([p.decide(raised, { decision: 'approve' }, manager), p.decide(raised, { decision: 'reject', reason: 'Too much' }, owner)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);

    const f = await p.add({ amount: 300_000 }, desk);
    expect(data(await p.decide(f, { decision: 'reject', reason: 'Not needed' }, manager))).toMatchObject({ status: 'rejected', decidedBy: 'general-manager user', rejectReason: 'Not needed' });
    const actions = (await runAsSystem(() => AuditLog.find({ entity: 'expense', entityId: f.id }).lean())).map((l) => l.action).sort();
    expect(actions).toEqual(['expense.reject', 'expense.submit']);
  });

  it('needs a second person above the limit, except for the owner', async () => {
    const p = await property();
    const accountant = await createUserWithRole(orgId, 'accountant');
    const pending = async (user: User) => data<{ alerts: { pendingApprovals: number } }>(await call(user, 'GET', `${p.base}/dashboard`)).alerts.pendingApprovals;
    const e = await p.add({ amount: 200_000 }, manager);
    expect(e).toMatchObject({ status: 'pending', approvable: false, editable: true });
    expect((await p.decide(e, { decision: 'approve' }, manager)).statusCode).toBe(403);
    expect([await pending(manager), await pending(accountant), await pending(owner)]).toEqual([0, 1, 1]);
    expect((await p.list('?status=pending', accountant))[0]!.approvable).toBe(true);
    const ok = data<ExpenseRecord>(await p.decide(e, { decision: 'approve' }, accountant));
    expect(ok.status).toBe('approved');

    // Raising your own afterwards, or one that approved itself, asks the other person again.
    expect(data(await p.patch(ok, { notes: 'Same amount' }, manager))).toMatchObject({ status: 'approved' });
    const again = (await p.list('', manager)).find((x) => x.id === e.id)!;
    expect(data(await p.patch(again, { amount: 250_000 }, manager))).toMatchObject({ status: 'pending', approvable: false, decidedBy: '' });
    const small = await p.add({ amount: 50_000 }, manager);
    expect(data(await p.patch(small, { amount: 150_000 }, manager))).toMatchObject({ status: 'pending' });

    const mine = await p.add({ amount: 200_000 }, owner);
    expect(mine.approvable).toBe(true);
    expect(data(await p.decide(mine, { decision: 'approve' }, owner))).toMatchObject({ status: 'approved' });
  });

  it('checks a changed or rejected expense again, and keeps an approved one for approvers', async () => {
    const p = await property();
    const e = await p.add({ amount: 50_000 }, desk);
    expect((await p.patch(e, { amount: 1 }, desk)).statusCode).toBe(403); // approved
    const raised = data<ExpenseRecord>(await p.patch(e, { amount: 500_000 }, manager));
    expect(raised).toMatchObject({ status: 'approved', autoApproved: false, decidedBy: 'general-manager user' });

    const waiting = await p.add({ amount: 200_000 }, desk);
    const rejected = data<ExpenseRecord>(await p.decide(waiting, { decision: 'reject', reason: 'Too much' }));
    expect(data(await p.patch(rejected, { amount: 150_000 }, desk))).toMatchObject({ status: 'pending', rejectReason: '', decidedBy: '' });
  });
});

describe('expenses', () => {
  it('shows people who only hand in theirs nothing else', async () => {
    const p = await property();
    const mine = await p.add({}, desk);
    const theirs = await p.add({}, desk2);
    expect((await p.list('', desk)).map((e) => e.id)).toEqual([mine.id]);
    expect(await p.list('', hr)).toHaveLength(2);
    expect(data<ExpenseSummary>(await call(desk, 'GET', `${p.base}/expenses/summary`)).count).toBe(1);
    expect((await call(desk, 'GET', `${p.base}/expenses/${theirs.id}`)).statusCode).toBe(404);
    expect((await p.submit({}, hr)).statusCode).toBe(403);
    expect((await call(desk, 'GET', `${p.base}/petty-cash`)).statusCode).toBe(403);
    expect((await call(desk, 'GET', `${p.base}/reports/budget`)).statusCode).toBe(403);
    expect((await call(other, 'GET', `${p.base}/expenses`)).statusCode).toBe(404);
  });

  it('refuses what cannot be right', async () => {
    const p = await property();
    const q = await property();
    for (const bad of [{ amount: 0 }, { vat: 10_000 }, { paid: true }, { paid: true, method: 'card' }, { date: addDays(today, 1) }, { paid: true, method: 'card', paidOn: addDays(today, 1) }, { categoryId: q.cat('Laundry') }, { status: 'approved' }])
      expect((await p.submit(bad)).statusCode, JSON.stringify(bad)).toBe(422);
    const e = await p.add();
    data(await p.patch(e, { notes: 'First' }));
    expect((await p.patch(e, { notes: 'Second' })).statusCode).toBe(409);
  });

  it('filters, and adds up by category without recoverable VAT and rejected ones', async () => {
    const p = await property();
    const vendor = data<VendorRecord>(await call(owner, 'POST', `${p.base}/vendors`, { name: 'White Wave' }), 201);
    await p.add({ amount: 21_000, vat: 1_000, vatRecoverable: true, vendorId: vendor.id });
    await p.add({ amount: 10_500, vat: 500, categoryId: p.cat('Cleaning supplies'), paid: true, method: 'card', paidOn: today });
    await p.add({ amount: 30_000, categoryId: p.cat('Electricity'), date: addDays(today, -40), notes: 'Meter 7' });
    const no = await p.add({ amount: 700_000 });
    await p.decide(no, { decision: 'reject', reason: 'No way' });

    expect(data<ExpenseSummary>(await call(owner, 'GET', `${p.base}/expenses/summary`))).toMatchObject({
      count: 3,
      amount: 61_500,
      recoverableVat: 1_000,
      cost: 60_500,
      unpaid: 51_000,
      byCategory: [
        { name: 'Housekeeping', cost: 30_500, count: 2, children: [{ name: 'Laundry', cost: 20_000 }, { name: 'Cleaning supplies', cost: 10_500 }] },
        { name: 'Utilities', cost: 30_000, count: 1 },
      ],
    });
    const n = async (query: string) => (await p.list(query)).length;
    expect(await n(`?categoryId=${p.cat('Housekeeping')}`)).toBe(3); // with its sub-categories
    expect(await n(`?from=${addDays(today, -1)}`)).toBe(3);
    expect(await n(`?to=${addDays(today, -1)}`)).toBe(1);
    expect(await n('?status=rejected')).toBe(1);
    expect(await n('?paid=true')).toBe(1);
    expect(await n(`?vendorId=${vendor.id}`)).toBe(1);
    expect(await n('?q=white%20w')).toBe(1);
    expect(await n('?q=meter')).toBe(1);
    expect((await p.list('?sort=amount:asc')).map((e) => e.amount)).toEqual([10_500, 21_000, 30_000, 700_000]);
  });

  it('keeps receipts, up to five, images and PDF only', async () => {
    const p = await property();
    const e = await p.add({ amount: 200_000 }, desk);
    const upload = (bytes: Buffer, filename: string, type: string, user = desk) => {
      const { payload, headers } = multipartBody([{ name: 'file', filename, type, data: bytes }]);
      return ctx.app.inject({ method: 'POST', url: `/api/v1${p.base}/expenses/${e.id}/receipts`, headers: { ...user.headers, ...headers }, payload });
    };
    expect((await upload(PNG_BYTES, 'x.png', 'image/png', desk2)).statusCode).toBe(404);
    expect((await upload(Buffer.from('hello'), 'x.txt', 'text/plain')).statusCode).toBeGreaterThanOrEqual(400);
    const first = data<ExpenseRecord>(await upload(PNG_BYTES, 'bill.png', 'image/png'), 201);
    expect(first.receipts).toMatchObject([{ name: 'bill.png', mimeType: 'image/png' }]);
    expect((await ctx.app.inject({ method: 'GET', url: first.receipts[0]!.url.replace(/^https?:\/\/[^/]+/, '') })).statusCode).toBe(200);
    // Not through the general file routes, where people who only see their own expenses could find everybody's.
    expect(data<{ id: string }[]>(await call(desk2, 'GET', '/files')).map((f) => f.id)).not.toContain(first.receipts[0]!.id);
    expect((await call(desk2, 'GET', `/files/${first.receipts[0]!.id}/url`)).statusCode).toBe(404);
    // The approver's version is still the current one: a receipt does not change the expense.
    expect(first.updatedAt).toBe(e.updatedAt);
    const more = await Promise.all(Array.from({ length: 6 }, (_, i) => upload(PNG_BYTES, `${i}.png`, 'image/png')));
    expect(more.filter((r) => r.statusCode === 201)).toHaveLength(4);
    const left = data<ExpenseRecord>(await call(desk, 'DELETE', `${p.base}/expenses/${e.id}/receipts/${first.receipts[0]!.id}`));
    expect(left.receipts).toHaveLength(4);
  });

  it('deletes softly and with a trace', async () => {
    const p = await property();
    const e = await p.add();
    expect((await call(desk, 'DELETE', `${p.base}/expenses/${e.id}`)).statusCode).toBe(404);
    data(await call(manager, 'DELETE', `${p.base}/expenses/${e.id}`));
    expect(await p.list()).toHaveLength(0);
    expect(await runAsSystem(() => AuditLog.countDocuments({ entityId: e.id, action: 'expense.delete' }))).toBe(1);
  });
});

describe('categories, budgets and vendors', () => {
  it('measures a month against the budget it had', async () => {
    const p = await property();
    const budget = async (name: string, from: string, amount: number | null) => data(await call(manager, 'PUT', `${p.base}/expense-categories/${p.cat(name)}/budget`, { from, amount }));
    await budget('Laundry', lastMonth, 40_000);
    await budget('Laundry', thisMonth, 50_000);
    await budget('Cleaning supplies', thisMonth, 10_000);
    await budget('Marketing', thisMonth, 7_000);
    await p.add({ amount: 21_000, vat: 1_000, vatRecoverable: true });
    await p.add({ amount: 200_000 });
    await p.add({ amount: 3_000, categoryId: p.cat('Water') });
    const report = async (month: string) => data<BudgetReport>(await call(hr, 'GET', `${p.base}/reports/budget?month=${month}`));
    const now = await report(thisMonth);
    expect(now.rows.find((r) => r.name === 'Housekeeping')).toMatchObject({ ownBudget: null, budget: 60_000, actual: 20_000, pending: 200_000 });
    expect(now.totals).toEqual({ budget: 67_000, actual: 23_000, pending: 200_000, unbudgeted: 3_000 });
    expect((await report(lastMonth)).totals).toMatchObject({ budget: 40_000, actual: 0 });
    await budget('Housekeeping', thisMonth, 90_000); // its own budget wins over the sum
    expect((await report(thisMonth)).rows.find((r) => r.name === 'Housekeeping')!.budget).toBe(90_000);
  });

  it('keeps used categories, and two levels', async () => {
    const p = await property();
    const add = (body: object, user = owner) => call(user, 'POST', `${p.base}/expense-categories`, body);
    expect((await add({ name: 'X' }, desk)).statusCode).toBe(403);
    const boats = data<ExpenseCategoryRecord>(await add({ name: 'Boats' }), 201);
    expect((await add({ name: 'boats' })).statusCode).toBe(422);
    const fuel = data<ExpenseCategoryRecord>(await add({ name: 'Fuel', parentId: boats.id }), 201);
    expect((await add({ name: 'Diesel', parentId: fuel.id })).statusCode).toBe(422);
    expect((await call(owner, 'DELETE', `${p.base}/expense-categories/${boats.id}`)).statusCode).toBe(409);
    const e = await p.add({ categoryId: fuel.id });
    expect(e).toMatchObject({ categoryName: 'Fuel', parentName: 'Boats' });
    expect((await call(owner, 'DELETE', `${p.base}/expense-categories/${fuel.id}`)).statusCode).toBe(409);
    data(await call(owner, 'PATCH', `${p.base}/expense-categories/${fuel.id}`, { active: false }));
    expect((await p.submit({ categoryId: fuel.id })).statusCode).toBe(422);
    data(await p.patch(e, { notes: 'Still editable' }));
  });

  it('checks vendors, and shows bank details only to people who see all expenses', async () => {
    const p = await property();
    const url = `${p.base}/vendors`;
    expect((await call(owner, 'POST', url, { name: 'A', iban: 'AE080331234567890123456' })).statusCode).toBe(422);
    expect((await call(owner, 'POST', url, { name: 'A', trn: '123' })).statusCode).toBe(422);
    expect((await call(desk, 'POST', url, { name: 'A' })).statusCode).toBe(403);
    const v = data<VendorRecord>(await call(owner, 'POST', url, { name: 'Acme', trn: '100000000000003', iban: 'ae07 0331 2345 6789 0123 456', categoryId: p.cat('Repairs') }), 201);
    expect(v.iban).toBe(IBAN);
    expect((await call(owner, 'POST', url, { name: 'ACME' })).statusCode).toBe(422);
    expect(data<VendorRecord[]>(await call(desk, 'GET', url))[0]).toMatchObject({ name: 'Acme', iban: '' });
    expect(data<VendorRecord[]>(await call(hr, 'GET', url))[0]!.iban).toBe(IBAN);
    data(await call(owner, 'PUT', `${url}/${v.id}`, { name: 'Acme', active: false }));
    expect((await p.submit({ vendorId: v.id })).statusCode).toBe(422);
  });
});

describe('petty cash', () => {
  const first = `${lastMonth}-01`;
  const petty = (amount: number, paidOn: string) => ({ amount, date: paidOn, paid: true, method: 'petty_cash', paidOn });

  it('keeps a running balance over the months', async () => {
    const p = await property();
    expect((await p.submit(petty(1_000, today))).statusCode).toBe(409); // not opened yet
    data(await call(manager, 'POST', `${p.base}/petty-cash/opening`, { date: first, amount: 100_000 }), 201);
    expect((await call(manager, 'POST', `${p.base}/petty-cash/opening`, { date: first, amount: 1 })).statusCode).toBe(409);
    expect((await p.submit(petty(1_000, addDays(first, -1)))).statusCode).toBe(409);
    await p.add(petty(30_000, addDays(first, 4)));
    data(await call(manager, 'POST', `${p.base}/petty-cash/top-ups`, { date: addDays(first, 2), amount: 20_000 }), 201);
    const no = await p.add(petty(150_000, addDays(first, 6)));
    const over = await p.cash(lastMonth);
    expect(over.entries.map((e) => [e.kind, e.amount, e.balance, e.pending])).toEqual([
      ['opening', 100_000, 100_000, false],
      ['top_up', 20_000, 120_000, false],
      ['expense', -30_000, 90_000, false],
      ['expense', -150_000, -60_000, true],
    ]);
    expect(over.blocked).toBe('pending_expenses');
    await p.decide(no, { decision: 'reject', reason: 'Too much for petty cash' });
    await p.add(petty(5_000, today));
    expect(await p.cash(lastMonth)).toMatchObject({ opening: 0, in: 120_000, out: 30_000, closing: 90_000, balance: 85_000, blocked: null });
    expect(await p.cash()).toMatchObject({ opening: 90_000, closing: 85_000, blocked: today < lastDayOf(thisMonth) ? 'not_over' : null });
  });

  it('lets only the owner reopen the latest reconciled month, with a reason on record', async () => {
    const p = await property();
    const before = monthOf(addDays(first, -1));
    data(await call(owner, 'POST', `${p.base}/petty-cash/opening`, { date: `${before}-01`, amount: 50_000 }), 201);
    const reconcile = async (month: string, expected: number, counted: number) => data(await call(manager, 'POST', `${p.base}/petty-cash/reconciliations`, { month, expected, counted }), 201);
    await reconcile(before, 50_000, 49_000);
    await reconcile(lastMonth, 49_000, 49_000);
    const reopen = (month: string, user = owner, reason = 'Counted the wrong box') => call(user, 'POST', `${p.base}/petty-cash/reopen`, { month, reason });
    expect((await reopen(lastMonth, manager)).statusCode).toBe(403);
    expect((await reopen(lastMonth, owner, '')).statusCode).toBe(422);
    expect((await reopen(before)).statusCode).toBe(409); // the later one first
    expect((await reopen(thisMonth)).statusCode).toBe(409);
    expect(data<PettyCashBook>(await reopen(lastMonth))).toMatchObject({ reconciliation: null, blocked: null, lockedThrough: lastDayOf(before) });
    expect(data<PettyCashBook>(await reopen(before))).toMatchObject({ reconciliation: null, closing: 50_000, lockedThrough: null });
    await p.add(petty(1_000, `${before}-02`));
    await reconcile(before, 49_000, 49_000);
    const log = await runAsSystem(() => AuditLog.find({ action: 'petty_cash.reopen', propertyId: p.id }).sort({ createdAt: 1 }).lean());
    expect(log).toHaveLength(2);
    expect(log[1]!.changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'counted', from: 49_000 }), expect.objectContaining({ field: 'reason', to: 'Counted the wrong box' })]));
  });

  it('closes a month with the counted cash and lets nothing change it afterwards', async () => {
    const p = await property();
    data(await call(owner, 'POST', `${p.base}/petty-cash/opening`, { date: first, amount: 50_000 }), 201);
    const e = await p.add(petty(8_000, addDays(first, 1)));
    const reconcile = (body: object, user = manager) => call(user, 'POST', `${p.base}/petty-cash/reconciliations`, { month: lastMonth, counted: 41_500, expected: 42_000, ...body });
    expect((await reconcile({}, desk)).statusCode).toBe(403);
    expect((await reconcile({ expected: 41_000 })).statusCode).toBe(409);
    if (today < lastDayOf(thisMonth)) expect((await reconcile({ month: thisMonth })).statusCode).toBe(409);
    const [a, b] = await Promise.all([reconcile({}), reconcile({})]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    const book = await p.cash(lastMonth);
    expect(book).toMatchObject({ closing: 41_500, balance: 41_500, lockedThrough: lastDayOf(lastMonth), reconciliation: { expected: 42_000, counted: 41_500 } });
    expect(book.entries.at(-1)).toMatchObject({ kind: 'difference', amount: -500, balance: 41_500 });
    expect((await p.cash()).opening).toBe(41_500);

    const [locked] = await p.list();
    expect(locked).toMatchObject({ id: e.id, locked: true });
    expect((await p.patch(e, { amount: 7_000 })).statusCode).toBe(409);
    expect((await p.patch(e, { paid: false })).statusCode).toBe(409);
    expect((await call(owner, 'DELETE', `${p.base}/expenses/${e.id}`)).statusCode).toBe(409);
    data(await p.patch(e, { notes: 'Notes are fine' }));
    expect((await p.submit(petty(1_000, addDays(first, 3)))).statusCode).toBe(409);
    expect((await call(owner, 'POST', `${p.base}/petty-cash/top-ups`, { date: addDays(first, 3), amount: 1_000 })).statusCode).toBe(409);
    expect((await call(owner, 'DELETE', `${p.base}/petty-cash/entries/${book.entries[0]!.id}`)).statusCode).toBe(409);
    expect(await runAsSystem(() => Expense.countDocuments({ propertyId: p.id }))).toBe(1);
  });
});
