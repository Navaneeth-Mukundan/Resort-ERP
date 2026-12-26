import ExcelJS from 'exceljs';
import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REPORTS, REPORT_IDS, REPORT_TEXT, addDays, eachDay } from '@resort/shared';
import type { InvoiceRecord, OverviewResult, RegistrationTemplate, ReportData, ReportId } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { seedBookings } from '../../scripts/seed-bookings';
import { seedEmployees } from '../../scripts/seed-employees';
import { seedExpenses } from '../../scripts/seed-expenses';
import { seedGuests } from '../../scripts/seed-guests';
import { runAsSystem } from '../../tenancy/context';
import { AuditLog } from '../audit/model';
import { Folio, Invoice } from '../billing/models';
import type { InvoiceDoc } from '../billing/models';
import { Booking, TaxConfig } from '../bookings/models';
import { ensureTaxConfigs, todayInZone } from '../bookings/service';
import type { BookingRow } from '../bookings/service';
import { Expense } from '../expenses/models';
import type { ExpenseDoc } from '../expenses/models';
import { Guest } from '../guests/models';
import { Property } from '../identity/models';

/**
 * The reports against the demo seed (always the same bookings, relative to today). Expected totals are worked out here with
 * plain loops over what is stored, without the code of the reports. The first property also charges a municipality fee of
 * 4% and a tourism fee of AED 15 a night, both with VAT on top; the second one only VAT.
 */
type User = Awaited<ReturnType<typeof createUserWithRole>>;
type Row<T> = T & { propertyId: Types.ObjectId; _id: Types.ObjectId };
let ctx: Awaited<ReturnType<typeof testApp>>;
let owner: User;
let accountant: User;
let desk: User;
let hr: User;
let viewer: User;
let limited: User;
let stranger: User;
let [saadiyat, yas] = ['', ''];
let bookings: Row<BookingRow>[] = [];
let folios: Row<{ date: string; pricing: { extrasTotal: number }; invoiceId: unknown }>[] = [];
let expenses: Row<ExpenseDoc>[] = [];
let invoices: Row<InvoiceDoc>[] = [];
const today = todayInZone('Asia/Dubai');
const [from, to] = [addDays(today, -40), today];

const call = (method: 'GET' | 'POST' | 'PUT', url: string, user = owner, payload?: unknown) => ctx.app.inject({ method, url: `/api/v1${url}`, headers: user.headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const data = <T>(res: { statusCode: number; body: string; json(): { data: T } }, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json().data;
};
const report = async (id: ReportId, query = '', user = owner) => data<ReportData>(await call('GET', `/reports/${id}?from=${from}&to=${to}${query}`, user));
const figure = (r: ReportData, key: string) => r.figures.find((f) => f.key === key)!.value;
const tableOf = (r: ReportData, key: string) => r.tables.find((t) => t.key === key)!;
const cell = (r: ReportData, table: string, row: string, column: string) => { const t = tableOf(r, table); return t.rows.find((x) => x[0] === row)?.[t.columns.findIndex((c) => c.key === column || c.label === column)] ?? 0; };
const load = async () => {
  await runAsSystem(async () => {
    bookings = await Booking.find({}).lean<typeof bookings>();
    folios = await Folio.find({}).lean<typeof folios>();
    expenses = await Expense.find({}).lean<typeof expenses>();
    invoices = await Invoice.find({}).lean<typeof invoices>();
  });
};

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  const { orgId } = await createOrg('Reports');
  const org = new Types.ObjectId(orgId);
  owner = await createUserWithRole(orgId, 'owner');
  for (const [slug, name] of [['saadiyat', 'Beach Villas'], ['yas', 'Marina Resort']] as const) {
    const { id } = data<{ id: string }>(await call('POST', '/properties', owner, { name }), 201);
    await runAsSystem(() => Property.updateOne({ _id: id }, { $set: { slug, status: 'active', 'invoiceSettings.legalName': `${name} LLC`, 'taxProfile.trn': slug === 'yas' ? '100000000000011' : '100000000000003', 'address.line1': '1 Road', 'address.city': 'Abu Dhabi' } }));
    const type = data<{ id: string }>(await call('POST', `/properties/${id}/unit-types`, owner, { name: 'Villa', category: 'villa', defaultOccupancy: 2, baseRate: 200_000 }), 201);
    const room = data<{ id: string }>(await call('POST', `/properties/${id}/unit-types`, owner, { name: 'Room', category: 'room', defaultOccupancy: 2, baseRate: 90_000 }), 201);
    data(await call('POST', `/properties/${id}/units`, owner, { unitTypeId: type.id, names: ['V1', 'V2', 'V3', 'V4'] }), 201);
    data(await call('POST', `/properties/${id}/units`, owner, { unitTypeId: room.id, names: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'] }), 201);
    if (slug === 'saadiyat') saadiyat = id;
    else yas = id;
  }
  await runAsSystem(async () => {
    const scope = { orgId: org, propertyId: new Types.ObjectId(saadiyat) };
    await ensureTaxConfigs(scope);
    await TaxConfig.updateOne({ propertyId: scope.propertyId, code: 'municipality_fee' }, { $set: { value: 400, enabled: true } });
    await TaxConfig.updateOne({ propertyId: scope.propertyId, code: 'tourism_fee' }, { $set: { value: 1500, enabled: true } });
    await seedGuests(org);
  });
  await seedBookings(org, new Types.ObjectId(owner.userId));
  await seedExpenses(org, new Types.ObjectId(owner.userId));
  await seedEmployees(org);
  accountant = await createUserWithRole(orgId, 'accountant');
  desk = await createUserWithRole(orgId, 'front-office');
  hr = await createUserWithRole(orgId, 'hr');
  viewer = await createUserWithRole(orgId, 'viewer');
  limited = await createUserWithRole(orgId, 'general-manager', { propertyId: yas });
  stranger = await createUserWithRole((await createOrg('Reports other')).orgId, 'owner');
  await load();

  // On top of the seed: a reduction on one invoice, another one that was wrong and issued again, and an invoice for a fee.
  const [reduced, wrong] = invoices.filter((i) => String(i.propertyId) === saadiyat);
  const base = `/properties/${saadiyat}`;
  data(await call('POST', `${base}/invoices/${String(reduced!._id)}/credit-notes`, owner, { scope: 'amounts', reason: 'Broken shower', lines: [{ index: 0, amount: 21_000 }] }), 201);
  data(await call('POST', `${base}/invoices/${String(wrong!._id)}/credit-notes`, owner, { scope: 'whole', reason: 'Wrong name' }), 201);
  data(await call('POST', `${base}/folios/${String(wrong!.folioId)}/invoice`), 201);
  for (const b of bookings.filter((x) => x.cancellation && x.cancellation.penalty > 0).slice(0, 40)) data<InvoiceRecord>(await call('POST', `/properties/${String(b.propertyId)}/folios/${String(b._id)}/invoice`), 201);
  await load();
}, 120_000);
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

const dubai = (at: Date) => new Date(at).toLocaleString('sv-SE', { timeZone: 'Asia/Dubai' }).slice(0, 10);
const inside = (d: string) => d >= from && d <= to;
const at = (id: string) => (x: { propertyId: Types.ObjectId }) => !id || String(x.propertyId) === id;
const plus = (list: number[]) => list.reduce((a, b) => a + b, 0);
const stayed = (b: BookingRow) => ['confirmed', 'checked_in', 'checked_out'].includes(b.status);
/** Nights after discount. The seed's prices are round, so each one is a whole number of fils. */
const rooms = (id: string) => plus(bookings.filter(at(id)).filter(stayed).flatMap((b) => b.pricing.units.flatMap((u) => u.nights).filter((n) => inside(n.date)).map((n) => (n.total * (10_000 - (b.discount?.value ?? 0))) / 10_000)));
const extras = (id: string) => plus(bookings.filter(at(id)).filter((b) => stayed(b) && inside(b.arrival)).map((b) => b.pricing.extrasTotal));
const bills = (id: string) => plus(folios.filter(at(id)).filter((f) => inside(f.date)).map((f) => f.pricing.extrasTotal));
/** A fee without the taxes on nights: 4%, AED 15 a night and 5% on all of it, or only the 5%. */
const feeWithoutTax = (b: Row<BookingRow>) => {
  const fee = b.cancellation!.penalty;
  const nights = (b.pricing.accommodationTotal * (10_000 - (b.discount?.value ?? 0))) / 10_000;
  const fees = String(b.propertyId) === saadiyat ? Math.round(nights * 0.04) + 1500 * b.nights : 0;
  if (fee === b.pricing.grandTotal) return b.pricing.netTotal;
  return Math.round((fee * nights) / (nights + fees + Math.round((nights + fees) * 0.05)));
};
const penalties = (id: string) => bookings.filter(at(id)).filter((b) => (b.cancellation?.penalty ?? 0) > 0 && inside(dubai(b.cancellation!.at)));
const credits = (id: string) => plus(invoices.filter(at(id)).filter((i) => i.type === 'credit_note' && i.scope === 'amounts' && inside(i.issueDate)).map((i) => i.net));
const income = (id: string) => rooms(id) + extras(id) + bills(id) + plus(penalties(id).map(feeWithoutTax)) - credits(id);
const approved = (id: string) => expenses.filter(at(id)).filter((e) => e.status === 'approved' && inside(e.date));
const costs = (id: string) => plus(approved(id).map((e) => e.amount - (e.vatRecoverable ? e.vat : 0)));

describe('profit and loss', () => {
  it('matches the stored bookings, bills, credit notes and expenses, per property and combined', async () => {
    const r = await report('profit-loss');
    expect(penalties(saadiyat).length).toBeGreaterThan(0);
    expect(credits('')).toBeGreaterThan(0);
    for (const [column, id] of [['Beach Villas', saadiyat], ['Marina Resort', yas], ['combined', '']] as const) {
      const line = (key: string) => cell(r, 'profit_loss', key, column);
      expect(line('#room'), column).toBe(rooms(id));
      expect(line('#extras')).toBe(extras(id));
      expect(line('#folio')).toBe(bills(id));
      expect(line('#fee')).toBe(plus(penalties(id).map(feeWithoutTax)));
      expect(line('#credit')).toBe(-credits(id) || 0);
      expect(line('#total_revenue')).toBe(income(id));
      expect(line('#total_expenses')).toBe(costs(id));
      expect(line('#payroll')).toBe('#not_tracked');
      expect(line('#profit')).toBe(income(id) - costs(id));
    }
    expect(figure(r, 'profit')).toBe(income('') - costs(''));
    // One property alone gives the same numbers as its column.
    expect(figure(await report('profit-loss', `&propertyId=${yas}`), 'profit')).toBe(income(yas) - costs(yas));
  });

  it('agrees with the overview, the revenue report and the occupancy report', async () => {
    const overview = data<OverviewResult>(await call('GET', `/properties/overview?from=${from}&to=${to}`));
    const [pl, revenue, occupancy] = [await report('profit-loss'), await report('revenue'), await report('occupancy')];
    expect(overview.totals).toMatchObject({ revenue: figure(pl, 'revenue'), expenses: figure(pl, 'expenses'), profit: figure(pl, 'profit'), adr: figure(occupancy, 'adr'), revpar: figure(occupancy, 'revpar') });
    expect(figure(revenue, 'revenue')).toBe(income(''));
    for (const t of ['types', 'unit_types']) expect(tableOf(revenue, t).total![tableOf(revenue, t).columns.findIndex((c) => c.key === 'amount')], t).toBe(income(''));
    for (const t of ['sources', 'properties']) expect(tableOf(revenue, t).total![4], t).toBe(income(''));
    expect(tableOf(occupancy, 'days').total![4]).toBe(rooms(''));
    const nights = eachDay(from, to).reduce((s, d) => s + bookings.filter((b) => stayed(b) && b.arrival <= d && b.departure > d).length, 0);
    expect(figure(occupancy, 'sold')).toBe(nights);
    expect(tableOf(await report('occupancy', '&by=month'), 'months').total).toEqual(tableOf(occupancy, 'days').total);
  });
});

describe('tax report', () => {
  it('adds up VAT and every fee of the invoices, less the credit notes', async () => {
    const r = await report('tax');
    const issued = invoices.filter((i) => inside(i.issueDate));
    expect(issued.some((i) => i.scope === 'whole')).toBe(true);
    const sign = (i: InvoiceDoc) => (i.type === 'credit_note' ? -1 : 1);
    for (const [name, id] of [['Beach Villas', saadiyat], ['Marina Resort', yas]] as const) {
      const vat = plus(issued.filter(at(id)).map((i) => sign(i) * i.vat));
      const input = plus(approved(id).filter((e) => e.vatRecoverable).map((e) => e.vat));
      expect(cell(r, 'tax_summary', name, 'vat')).toBe(vat);
      expect(cell(r, 'tax_summary', name, 'input_vat')).toBe(input);
      expect(cell(r, 'tax_summary', name, 'net_vat')).toBe(vat - input);
      expect(cell(r, 'tax_summary', name, 'taxable')).toBe(plus(issued.filter(at(id)).map((i) => sign(i) * i.net)));
    }
    expect(figure(r, 'vat')).toBe(plus(issued.map((i) => sign(i) * i.vat)));
    expect(tableOf(r, 'documents').total!.slice(6)).toEqual([plus(issued.map((i) => sign(i) * i.net)), plus(issued.map((i) => sign(i) * i.vat)), plus(issued.map((i) => sign(i) * i.total))]);

    // What the guests with an invoice were charged for each fee: the wrong invoice and its credit note cancel out.
    const billed = bookings.filter((b) => b.invoiceId && issued.some((i) => String(i._id) === String(b.invoiceId)));
    const stays = billed.filter(stayed);
    const charged = (fee: string) => plus(stays.flatMap((b) => b.pricing.taxes.filter((t) => t.name === fee).map((t) => t.amount)));
    expect(charged('Tourism fee')).toBeGreaterThan(0);
    // Of a cancellation fee: what is neither revenue nor VAT.
    const rest = plus(billed.filter((b) => !stayed(b) && String(b.propertyId) === saadiyat).map((b) => { const i = issued.find((x) => String(x._id) === String(b.invoiceId))!; return i.total - i.vat - feeWithoutTax(b); }));
    expect(figure(r, 'fees')).toBe(charged('Tourism fee') + charged('Municipality fee') + rest);
    expect(Number(cell(r, 'fees', 'Tourism fee', 'amount'))).toBeGreaterThanOrEqual(charged('Tourism fee'));
    // VAT of the stays is 5% of the nights, extras and fees.
    expect(plus(stays.map((b) => b.pricing.taxes.find((t) => t.name === 'VAT')!.amount))).toBe(plus(stays.map((b) => { const i = issued.find((x) => String(x._id) === String(b.invoiceId))!; return i.vat; })));
  });

  it('lists finished bills that have no invoice', async () => {
    const r = await report('tax');
    const open = bookings.filter((b) => b.status === 'checked_out' && !b.invoiceId && inside(b.departure) && b.total > (b.credited ?? 0));
    expect(open.length).toBeGreaterThan(0);
    expect(tableOf(r, 'not_invoiced').total![4]).toBe(plus(open.map((b) => b.total - (b.credited ?? 0))) + plus(folios.filter((f) => !f.invoiceId && inside(f.date)).map((f) => (f as unknown as { total: number }).total)));
    expect(r.notes).toContain('not_invoiced');
  });
});

describe('the other reports', () => {
  it('payments match the recorded payments by method and by user', async () => {
    const r = await report('payments');
    const paid = bookings.flatMap((b) => b.payments).filter((p) => inside(dubai(p.at)));
    const net = (rows: typeof paid) => plus(rows.map((p) => (p.kind === 'refund' ? -p.amount : p.amount)));
    expect(figure(r, 'net')).toBe(net(paid));
    expect(cell(r, 'methods', '#card', 'net_received')).toBe(net(paid.filter((p) => p.method === 'card')));
    expect(tableOf(r, 'users').total![3]).toBe(net(paid));
  });

  it('outstanding balances, expenses and budget match what is stored', async () => {
    const owed = [...bookings.filter((b) => b.status !== 'confirmed'), ...folios].map((b) => (b as { balance: number }).balance).filter((n) => n > 0);
    expect(figure(await report('outstanding'), 'owed_all')).toBe(plus(owed));
    const r = await report('expenses');
    expect(figure(r, 'cost')).toBe(costs(''));
    for (const t of ['categories', 'vendors']) expect(tableOf(r, t).total!.at(-2)).toBe(costs(''));
    expect(tableOf(r, 'budget').total![2]).toBe(costs(''));
    // A whole month uses the whole budget, as on the budget page.
    const month = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
    const last = addDays(`${today.slice(0, 7)}-01`, -1);
    const page = data<{ totals: { budget: number; actual: number } }>(await call('GET', `/properties/${yas}/reports/budget?month=${month}`));
    const whole = data<ReportData>(await call('GET', `/reports/expenses?from=${month}-01&to=${last}&propertyId=${yas}`));
    expect(page.totals.budget).toBeGreaterThan(0);
    expect([figure(whole, 'budget'), figure(whole, 'cost')]).toEqual([page.totals.budget, page.totals.actual]);
  });

  it('arrivals, departures, guests, staff and documents', async () => {
    const r = await report('front-desk');
    const arrived = bookings.filter((b) => stayed(b) && inside(b.arrival));
    expect(figure(r, 'arrivals')).toBe(arrived.length);
    expect(figure(r, 'departures')).toBe(bookings.filter((b) => stayed(b) && inside(b.departure)).length);
    const mix = await report('guests');
    expect(figure(mix, 'guests')).toBe(plus(arrived.map((b) => b.adults + b.children)));
    expect(tableOf(mix, 'nationalities').total![1]).toBe(arrived.length);
    expect(tableOf(mix, 'sources').total).toEqual(tableOf(mix, 'nationalities').total);
    const staff = data<ReportData>(await call('GET', `/reports/staff?from=${today}&to=${addDays(today, 30)}`, hr));
    expect(figure(staff, 'staff')).toBe(25);
    expect([figure(staff, 'expired'), figure(staff, 'expiring')]).toEqual([2, 6]);
  });

  it('writes guests with the columns and order of the template', async () => {
    const url = '/reports/guest-registration/template';
    expect(data<RegistrationTemplate>(await call('GET', url, desk)).columns[0]).toBe('full_name');
    expect((await call('PUT', url, desk, { columns: ['id_number'] })).statusCode).toBe(403);
    expect((await call('PUT', url, limited, { columns: ['id_number'] })).statusCode).toBe(403);
    expect((await call('PUT', url, owner, { columns: ['unit', 'unit'] })).statusCode).toBe(422);
    expect(data<RegistrationTemplate>(await call('PUT', url, owner, { columns: ['id_number', 'last_name', 'arrival'] })).columns).toEqual(['id_number', 'last_name', 'arrival']);
    const t = tableOf(await report('guest-registration', '', desk), 'registration');
    expect(t.columns.map((c) => c.key)).toEqual(['id_number', 'last_name', 'arrival']);
    const here = bookings.filter((b) => ['checked_in', 'checked_out'].includes(b.status) && inside(b.arrival));
    expect(t.rows).toHaveLength(here.length);
    const guests = new Map((await runAsSystem(() => Guest.find({}).lean<{ _id: Types.ObjectId; idNumber: string }[]>())).map((g) => [String(g._id), g.idNumber]));
    expect(t.rows.map((x) => x[0]).sort()).toEqual(here.map((b) => guests.get(String(b.guestId))).sort());
  });
});

describe('who sees what', () => {
  it('follows the permission of each report', async () => {
    const seen = async (user: User) => {
      const out: string[] = [];
      for (const id of REPORT_IDS) if ((await call('GET', `/reports/${id}?from=${today}&to=${today}`, user)).statusCode === 200) out.push(id);
      return out;
    };
    const money = REPORT_IDS.filter((id) => REPORTS[id].permission === 'reports.financial.view');
    const operations = ['occupancy', 'front-desk', 'guests'];
    expect(await seen(owner)).toEqual([...REPORT_IDS]);
    expect((await seen(accountant)).sort()).toEqual([...operations, ...money, 'staff'].sort());
    expect(await seen(desk)).toEqual([...operations, 'guest-registration']);
    expect(await seen(viewer)).toEqual(operations);
    expect(await seen(hr)).toEqual(['staff']);
    for (const id of money) expect((await call('GET', `/reports/${id}/export?from=${from}&to=${to}&format=xlsx`, desk)).statusCode, id).toBe(403);
  });

  it('leaves money out of the occupancy report, and documents out of the staff report', async () => {
    const r = await report('occupancy', '', viewer);
    expect(JSON.stringify(r)).not.toMatch(/adr|revpar|money/);
    expect(tableOf(await report('staff', '', accountant), 'expiry')).toBeUndefined();
  });

  it('stays inside the properties and the organization of the caller', async () => {
    expect((await report('profit-loss', '', limited)).properties.map((p) => p.name)).toEqual(['Marina Resort']);
    expect((await call('GET', `/reports/tax?from=${from}&to=${to}&propertyId=${saadiyat}`, limited)).statusCode).toBe(403);
    expect((await call('GET', `/reports/tax?from=${from}&to=${to}&propertyId=${saadiyat}`, stranger)).statusCode).toBe(404);
    expect((await call('GET', `/reports/tax?from=${to}&to=${from}`)).statusCode).toBe(422);
    expect((await call('GET', '/reports/tax?from=2020-01-01&to=2026-01-01')).statusCode).toBe(422);
  });
});

describe('files', () => {
  it('writes the same totals to Excel as real numbers, and every report as a PDF', async () => {
    const res = await call('GET', `/reports/profit-loss/export?from=${from}&to=${to}&format=xlsx`, accountant);
    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    expect(res.headers['content-disposition']).toBe(`attachment; filename="profit-loss-${from}-${to}.xlsx"`);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(res.rawPayload as unknown as ArrayBuffer);
    const values: unknown[][] = [];
    book.getWorksheet(REPORT_TEXT.tables.profit_loss)!.eachRow((row) => values.push((row.values as unknown[]).slice(1)));
    expect(values.find((v) => v[0] === 'Profit')).toEqual(['Profit', (income(saadiyat) - costs(saadiyat)) / 100, (income(yas) - costs(yas)) / 100, (income('') - costs('')) / 100]);
    expect(values.find((v) => v[0] === 'Payroll')).toEqual(['Payroll', 'Not tracked yet', 'Not tracked yet', 'Not tracked yet']);
    for (const id of REPORT_IDS)
      for (const format of ['pdf', 'xlsx']) {
        const file = await call('GET', `/reports/${id}/export?from=${from}&to=${to}&format=${format}`);
        expect(file.statusCode, id).toBe(200);
        expect(file.rawPayload.subarray(0, 4).toString('latin1')).toBe(format === 'pdf' ? '%PDF' : 'PK\u0003\u0004');
      }
    const log = await runAsSystem(() => AuditLog.countDocuments({ action: 'report.export' }));
    expect(log).toBe(1 + REPORT_IDS.length * 2);
  }, 60_000);

  it('has a word for everything a report can show', async () => {
    const missing = new Set<string>();
    const know = (list: keyof typeof REPORT_TEXT, key: string) => { if (!(key in REPORT_TEXT[list])) missing.add(`${list}.${key}`); };
    const value = (c: unknown) => { if (typeof c === 'string' && c.startsWith('#')) know('values', c.slice(1)); };
    for (const id of REPORT_IDS) {
      const r = await report(id);
      know('titles', id);
      know('charts', r.chart.key);
      r.chart.names?.forEach(value);
      r.chart.points.forEach((p) => value(p.label));
      r.figures.forEach((f) => know('figures', f.key));
      r.notes.forEach((n) => know('notes', n));
      for (const t of r.tables) {
        know('tables', t.key);
        t.columns.forEach((c) => { if (!c.label) know('columns', c.key); });
        [...t.rows, t.total ?? []].flat().forEach(value);
      }
    }
    expect([...missing]).toEqual([]);
  });
});
