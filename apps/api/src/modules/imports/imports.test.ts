import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IMPORT_COLUMNS, IMPORT_KINDS, addDays, suggestColumns } from '@resort/shared';
import type { BookingRecord, ImportKind, ImportOutcome, ImportSheet } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, multipartBody, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { AuditLog } from '../audit/model';
import { Booking, UnitNight } from '../bookings/models';
import { todayInZone } from '../bookings/service';
import { Employee } from '../employees/models';
import { Expense, ExpenseCategory, Vendor } from '../expenses/models';
import { Guest } from '../guests/models';
import { Property } from '../identity/models';
import { WebhookDelivery } from '../integrations/models';
import { Notification } from '../notifications/models';
import { ImportJob } from '../properties/models';

type User = Awaited<ReturnType<typeof createUserWithRole>>;
let ctx: Awaited<ReturnType<typeof testApp>>;
let orgId: string;
let owner: User;
let manager: User;
let desk: User;
let hr: User;
let id: string;
const today = todayInZone('Asia/Dubai');
const call = (user: User, method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: unknown) => ctx.app.inject({ method, url: `/api/v1${url}`, headers: user.headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const data = <T>(res: Awaited<ReturnType<typeof call>>, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json().data;
};
/** Runs an import of rows given as objects, with a column for every key that is used. */
const send = (kind: ImportKind, rows: Record<string, string>[], options: object = {}, user = owner) => {
  const keys = [...new Set([...IMPORT_COLUMNS[kind].filter((c) => c.required).map((c) => c.key), ...rows.flatMap((r) => Object.keys(r))])];
  return call(user, 'POST', `/properties/${id}/imports/${kind}`, { mapping: Object.fromEntries(keys.map((k, i) => [k, i])), rows: rows.map((r) => keys.map((k) => r[k] ?? '')), dryRun: false, ...options });
};
const run = async (kind: ImportKind, rows: Record<string, string>[], options: object = {}, user = owner) => data<ImportOutcome>(await send(kind, rows, options, user));
const errorsOf = async (kind: ImportKind, row: Record<string, string>, options: object = {}, user = owner) => (await run(kind, [row], { dryRun: true, ...options }, user)).rows[0]!.errors.join('; ');

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  ({ orgId } = await createOrg('Imports'));
  owner = await createUserWithRole(orgId, 'owner');
  manager = await createUserWithRole(orgId, 'general-manager');
  desk = await createUserWithRole(orgId, 'front-office');
  hr = await createUserWithRole(orgId, 'hr');
  id = data<{ id: string }>(await call(owner, 'POST', '/properties', { name: 'Import Villas' }), 201).id;
  await runAsSystem(() => Property.updateOne({ _id: id }, { $set: { status: 'active' } }));
  const typeId = data<{ id: string }>(await call(owner, 'POST', `/properties/${id}/unit-types`, { name: 'Villa', category: 'villa', defaultOccupancy: 2, baseRate: 100_000 }), 201).id;
  data(await call(owner, 'POST', `/properties/${id}/units`, { names: ['V1', 'V2'], unitTypeId: typeId }), 201);
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('template and reading', () => {
  it.each(IMPORT_KINDS)('the %s template is read back with every column known, and its examples have no unreadable cells', async (kind) => {
    const { base64 } = data<{ base64: string }>(await call(owner, 'GET', `/properties/${id}/imports/${kind}/template`));
    const form = multipartBody([{ name: 'file', filename: 'x.xlsx', data: Buffer.from(base64, 'base64') }]);
    const res = await ctx.app.inject({ method: 'POST', url: `/api/v1/properties/${id}/imports/${kind}/parse`, headers: { ...owner.headers, ...form.headers }, payload: form.payload });
    const sheet = data<ImportSheet>(res);
    expect(sheet.suggested).toEqual(suggestColumns(kind, sheet.headers));
    expect(Object.keys(sheet.suggested)).toHaveLength(IMPORT_COLUMNS[kind].length);
    const outcome = data<ImportOutcome>(await call(owner, 'POST', `/properties/${id}/imports/${kind}`, { mapping: sheet.suggested, rows: sheet.rows, dryRun: true, createMissing: true }));
    const errors = outcome.rows.flatMap((r) => r.errors).filter((e) => !e.startsWith('Unit:')); // the example unit is not one of ours
    expect(errors).toEqual([]);
  });

  it('needs the permissions of the kind, a known kind and the needed columns', async () => {
    expect((await send('guests', [{ firstName: 'A B' }], { dryRun: true }, desk)).statusCode).toBe(200);
    expect((await send('bookings', [{ guest: 'A B' }], { dryRun: true }, desk)).statusCode).toBe(403);
    expect((await send('expenses', [{ category: 'A' }], { dryRun: true }, desk)).statusCode).toBe(403);
    expect((await send('employees', [{ firstName: 'A' }], { dryRun: true }, desk)).statusCode).toBe(403);
    expect((await call(owner, 'GET', `/properties/${id}/imports/secrets/template`)).statusCode).toBe(404);
    expect((await call(owner, 'POST', `/properties/${id}/imports/guests`, { mapping: {}, rows: [['A']], dryRun: true })).statusCode).toBe(422);
    const other = await createUserWithRole((await createOrg('Other')).orgId, 'owner');
    expect((await send('guests', [{ firstName: 'A B' }], { dryRun: true }, other)).statusCode).toBe(404);
  });
});

describe('guests', () => {
  const aisha = { firstName: 'Aisha Khan', email: 'Aisha@Example.com', phone: '050 123 4567', nationality: 'United Arab Emirates', idType: 'Emirates ID', idNumber: '784-1990-1234567-1', dateOfBirth: '12/04/1990', vip: 'yes', tags: 'a, b' };
  it('a dry run writes nothing; the import does, and a second one finds them', async () => {
    expect(await run('guests', [aisha], { dryRun: true })).toMatchObject({ valid: 1, invalid: 0, imported: 0 });
    expect(await runAsSystem(() => Guest.countDocuments({ email: 'aisha@example.com' }))).toBe(0);
    expect(await run('guests', [aisha])).toMatchObject({ imported: 1 });
    expect(await runAsSystem(() => Guest.findOne({ email: 'aisha@example.com' }).lean())).toMatchObject({ firstName: 'Aisha', lastName: 'Khan', phone: '+971501234567', nationality: 'AE', idType: 'emirates_id', idNumberKey: '784199012345671', dateOfBirth: '1990-04-12', vip: true, tags: ['a', 'b'] });
    expect(await errorsOf('guests', { firstName: 'Someone Else', email: 'aisha@example.com' })).toContain('email already exists');
    expect(await errorsOf('guests', { firstName: 'Someone Else', idNumber: '784199012345671' })).toContain('ID number already exists');
    // One phone for a family is fine; the same person again is not.
    expect(await errorsOf('guests', { firstName: 'Omar Khan', phone: '0501234567' })).toBe('');
    expect(await errorsOf('guests', { firstName: 'aisha khan', phone: '0501234567' })).toContain('name and phone already exists');
    expect(await runAsSystem(() => ImportJob.countDocuments({ type: 'guests' }))).toBe(1);
    expect(await runAsSystem(() => AuditLog.countDocuments({ action: 'guests.import' }))).toBe(1);
  });

  it('says what is wrong, and imports the rest only when asked', async () => {
    const rows: Record<string, string>[] = [{ firstName: 'Good Guest', email: 'good@example.com' }, { firstName: 'Single' }, { firstName: 'Bad Date', dateOfBirth: '31/02/1990', nationality: 'Atlantis', email: 'nope' }, { firstName: 'Good Guest', email: 'good@example.com' }];
    const dry = await run('guests', rows, { dryRun: true });
    expect(dry.rows.map((r) => r.ok)).toEqual([true, false, false, false]);
    expect(dry.rows[2]!.errors).toHaveLength(3);
    expect(dry.rows[3]!.errors[0]).toContain('A row above');
    expect((await send('guests', rows)).statusCode).toBe(422);
    expect(await run('guests', rows, { skipInvalid: true })).toMatchObject({ imported: 1, invalid: 3 });
  });
});

describe('employees', () => {
  const priya = { firstName: 'Priya', lastName: 'Nair', department: 'Front Office', joiningDate: '2024-02-01', basic: '4,000', housing: '1500' };
  it('gives numbers, adds a department once, and keeps salaries to those who may see them', async () => {
    const rows = [priya, { ...priya, firstName: 'Omar', department: 'Pearl diving', designation: 'Diver' }, { ...priya, firstName: 'Lina', department: 'pearl diving', designation: 'Captain' }];
    expect((await run('employees', rows, { dryRun: true })).rows[1]!.errors.join()).toContain('does not exist');
    const done = await run('employees', rows, { createMissing: true });
    expect(done).toMatchObject({ imported: 3, created: ['Pearl diving', 'Pearl diving: Diver', 'pearl diving: Captain'] });
    const saved = await runAsSystem(() => Employee.find({ firstName: { $in: ['Priya', 'Omar', 'Lina'] } }).lean());
    expect(new Set(saved.map((e) => e.number)).size).toBe(3);
    expect(saved.find((e) => e.firstName === 'Priya')!.pay).toMatchObject({ basic: 400_000, housing: 150_000 });
    expect(new Set(saved.filter((e) => e.firstName !== 'Priya').map((e) => String(e.departmentId))).size).toBe(1);
    expect(await errorsOf('employees', priya)).toContain('already exists');
    const role = data<{ id: string }>(await call(owner, 'POST', '/roles', { name: 'HR without pay', permissions: ['employees.view', 'employees.manage'] }), 201).id;
    const noPay = await createUserWithRole(orgId, role);
    expect(await errorsOf('employees', { ...priya, firstName: 'New' }, {}, noPay)).toContain('access to salaries');
    expect(await errorsOf('employees', { ...priya, firstName: 'New' }, {}, hr)).toBe('');
  });
});

describe('past bookings', () => {
  const stay = { guest: 'Daniel Weber', email: 'daniel@example.com', arrival: '10/03/2025', departure: '13/03/2025', unit: 'v1', total: '2,520.00', paid: '2520', method: 'Card', source: 'Booking.com' };
  it('keep their total with the tax in it, hold their nights and count for the guest', async () => {
    expect(await run('bookings', [{ ...stay, reference: 'OLD-1' }, { ...stay, reference: '', arrival: '20/03/2025', departure: '21/03/2025', total: '100', paid: '40' }])).toMatchObject({ imported: 2 });
    const b = (await runAsSystem(() => Booking.findOne({ confirmationNo: 'OLD-1' }).lean()))!;
    expect(b).toMatchObject({ status: 'checked_out', source: 'booking_com', nights: 3, total: 252_000, paid: 252_000, balance: 0, pricing: { grandTotal: 252_000, inclusiveTaxTotal: 12_000, exclusiveTaxTotal: 0 } });
    expect(await runAsSystem(() => UnitNight.countDocuments({ bookingId: b._id }))).toBe(3);
    // Both rows are one guest, and nobody is told about old bookings.
    expect(await runAsSystem(() => Guest.find({ email: 'daniel@example.com' }).lean())).toMatchObject([{ stayCount: 2, totalSpend: 262_000 }]);
    expect(await runAsSystem(() => Notification.countDocuments({}))).toBe(0);
    expect(await runAsSystem(() => WebhookDelivery.countDocuments({}))).toBe(0);
    const open = data<BookingRecord>(await call(owner, 'GET', `/properties/${id}/bookings/${String(b._id)}`));
    expect(open.units[0]!.stayState).toBe('checked_out');
    const report = data<{ figures: { key: string; value: number }[] }>(await call(owner, 'GET', `/reports/revenue?propertyId=${id}&from=2025-03-10&to=2025-03-12`));
    expect(report.figures.map((f) => f.value)).toContain(240_000);
  });

  it('refuses taken nights, stays that are not over, numbers of our own and wrong money', async () => {
    expect(await errorsOf('bookings', { ...stay, arrival: '12/03/2025', departure: '14/03/2025' })).toContain('already has a booking');
    expect(await errorsOf('bookings', { ...stay, arrival: today, departure: addDays(today, 2) })).toContain('only stays that are over');
    expect(await errorsOf('bookings', { ...stay, arrival: '01/04/2025', departure: '02/04/2025', reference: 'old-1x' })).toBe('');
    expect(await errorsOf('bookings', { ...stay, arrival: '01/04/2025', departure: '02/04/2025', reference: 'OLD-1' })).toContain('another booking');
    const code = data<{ code: string }>(await call(owner, 'GET', `/properties/${id}`)).code;
    expect(await errorsOf('bookings', { ...stay, arrival: '01/04/2025', departure: '02/04/2025', reference: `${code}-2025-00009` })).toContain('given by Resort OS');
    expect(await errorsOf('bookings', { ...stay, arrival: '01/04/2025', departure: '02/04/2025', paid: '3000' })).toContain('more than the total');
    expect(await errorsOf('bookings', { ...stay, unit: 'Moon' })).toContain('does not exist');
    const two = await run('bookings', [{ ...stay, arrival: '01/04/2025', departure: '03/04/2025' }, { ...stay, arrival: '02/04/2025', departure: '04/04/2025' }], { dryRun: true });
    expect(two.rows.map((r) => r.ok)).toEqual([true, false]);
  });

  it('a cancelled one holds no nights and what was paid is the fee', async () => {
    await run('bookings', [{ ...stay, reference: 'OLD-2', status: 'Cancelled', paid: '500' }]);
    const b = (await runAsSystem(() => Booking.findOne({ confirmationNo: 'OLD-2' }).lean()))!;
    expect(b).toMatchObject({ status: 'cancelled', balance: 0, cancellation: { kind: 'cancelled', penalty: 50_000, refundDue: 0 } });
    expect(await runAsSystem(() => UnitNight.countDocuments({ bookingId: b._id }))).toBe(0);
  });
});

describe('expenses', () => {
  const bill = { date: '05/03/2025', category: 'Tent cleaning', amount: '1,575', vat: '75', vatRecoverable: 'yes', vendor: 'City Power', method: 'Bank transfer', paidOn: '10/03/2025', notes: 'March' };
  it('adds the category and vendor once, and is not imported twice', async () => {
    expect(await errorsOf('expenses', bill)).toContain('does not exist');
    const rows = Array.from({ length: 12 }, (_, i) => ({ ...bill, notes: `Row ${i}` }));
    expect(await run('expenses', rows, { createMissing: true })).toMatchObject({ imported: 12, created: ['Tent cleaning', 'City Power'] });
    expect(await runAsSystem(() => ExpenseCategory.countDocuments({ name: 'Tent cleaning' }))).toBe(1);
    expect(await runAsSystem(() => Vendor.countDocuments({ name: 'City Power' }))).toBe(1);
    expect(await runAsSystem(() => Expense.findOne({ notes: 'Row 3' }).lean())).toMatchObject({ amount: 157_500, vat: 7_500, cost: 150_000, paid: true, method: 'bank_transfer', paidOn: '2025-03-10' });
    expect((await run('expenses', rows, { dryRun: true })).invalid).toBe(12);
  });

  it('one above the limit waits for somebody else, unless the owner imports it', async () => {
    data(await call(owner, 'PUT', `/properties/${id}/expense-settings`, { approvalThreshold: 100_000 }));
    await run('expenses', [{ ...bill, notes: 'By the manager' }], {}, manager);
    await run('expenses', [{ ...bill, notes: 'By the owner' }]);
    expect(await runAsSystem(() => Expense.findOne({ notes: 'By the manager' }).lean())).toMatchObject({ status: 'pending' });
    expect(await runAsSystem(() => Expense.findOne({ notes: 'By the owner' }).lean())).toMatchObject({ status: 'approved' });
  });

  it('refuses days to come, unreadable money and VAT above the amount', async () => {
    expect(await errorsOf('expenses', { ...bill, category: 'Laundry', vendor: '', date: addDays(today, 2) })).toContain('still to come');
    expect(await errorsOf('expenses', { ...bill, category: 'Laundry', vendor: '', amount: 'lots' })).toContain('not an amount');
    expect(await errorsOf('expenses', { ...bill, category: 'Laundry', vendor: '', vat: '2000' })).toContain('less than the amount');
  });
});

describe('export', () => {
  it('gives the owner one workbook with everything of this organization and nothing of another', async () => {
    const stranger = await createUserWithRole((await createOrg('Stranger')).orgId, 'owner');
    data(await call(stranger, 'POST', '/guests', { firstName: 'Secret', lastName: 'Stranger' }), 201);
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/export', headers: owner.headers });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(res.rawPayload as unknown as ExcelJS.Buffer);
    expect(book.worksheets.map((s) => s.name)).toEqual(['Properties', 'Unit types', 'Units', 'Rate plans', 'Guests', 'Bookings', 'Payments', 'Invoices', 'Expenses', 'Vendors', 'Employees', 'Leave']);
    const rows = (name: string) => {
      const out: ExcelJS.CellValue[][] = [];
      book.getWorksheet(name)!.eachRow((r) => out.push((r.values as ExcelJS.CellValue[]).slice(1)));
      return out;
    };
    const guests = JSON.stringify(rows('Guests'));
    expect(guests).toContain('Aisha');
    expect(guests).toContain('•••• 67-1');
    expect(guests).not.toContain('784-1990');
    expect(guests).not.toContain('Secret');
    const [headers, ...bookings] = rows('Bookings');
    const old = bookings.find((r) => r.includes('OLD-1'))!;
    expect(old[headers!.indexOf('Total')]).toBe(2520);
    expect(old[headers!.indexOf('Arrival')]).toEqual(new Date('2025-03-10T00:00:00Z'));
    expect(old[headers!.indexOf('Units')]).toBe('V1');
    expect(rows('Payments')).toHaveLength(4);
    expect(await runAsSystem(() => AuditLog.countDocuments({ action: 'organization.export' }))).toBe(1);
  });

  it('is refused to everybody else', async () => {
    const cityOwner = await createUserWithRole(orgId, 'owner', { propertyId: id });
    for (const user of [manager, hr, desk, cityOwner]) expect((await call(user, 'GET', '/export')).statusCode).toBe(403);
  });
});
