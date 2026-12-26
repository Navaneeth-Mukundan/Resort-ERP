import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { addDays } from '@resort/shared';
import type { BookingRecord, CashReport, FolioListItem, FolioRecord, InvoiceRecord, InvoiceSummary, OutstandingReport, PaymentListItem } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { Booking, UnitNight } from '../bookings/models';
import { todayInZone } from '../bookings/service';
import { Guest } from '../guests/models';
import { Invoice } from './models';
import { startOfDay } from './service';

type User = { headers: { authorization: string }; userId: string };
let ctx: Awaited<ReturnType<typeof testApp>>;
let owner: User;
let desk: User;
let accountant: User;
let viewer: User;
let other: User;
let propertyId = '';
let guestId = '';
const units: Record<string, string> = {};
const today = todayInZone('Asia/Dubai');
const year = today.slice(0, 4);
const day = (n: number) => addDays(today, n);
const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, user: User, payload?: unknown) =>
  ctx.app.inject({ method, url: `/api/v1/properties${url}`, headers: user.headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const at = (path: string) => `/${propertyId}${path}`;
const data = <T>(res: { statusCode: number; body: string; json(): { data: T } }, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json().data;
};

async function book(unit: string, from: number, to: number, over: Record<string, unknown> = {}): Promise<BookingRecord> {
  return data(await call('POST', at('/bookings'), owner, { arrival: day(from), departure: day(to), guestId, units: [{ unitId: units[unit], ratePlanId: null, adults: 2, children: 0 }], ...over }), 201);
}
const act = (b: BookingRecord, action: string, body: unknown = {}, user = desk) => call('POST', at(`/bookings/${b.id}/units/${b.units[0]!.lineId}/${action}`), user, body);
const pay = (id: string, parts: unknown[], user = desk, kind = 'payment') => call('POST', at(`/folios/${id}/payments`), user, { kind, parts });
const folio = async (id: string): Promise<FolioRecord> => data(await call('GET', at(`/folios/${id}`), desk));
const invoiceOf = async (id: string): Promise<InvoiceRecord> => data(await call('GET', at(`/invoices/${id}`), desk));
const credit = (id: string, body: unknown, user = accountant) => call('POST', at(`/invoices/${id}/credit-notes`), user, body);
/** A stay that began yesterday, so checking out today leaves a night paid for. */
async function stay(unit: string, nights = 1): Promise<BookingRecord> {
  const b = await book(unit, 0, nights);
  data(await act(b, 'check-in'));
  return b;
}

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  const org = await createOrg('Billing');
  owner = await createUserWithRole(org.orgId, 'owner');
  desk = await createUserWithRole(org.orgId, 'front-office');
  accountant = await createUserWithRole(org.orgId, 'accountant');
  viewer = await createUserWithRole(org.orgId, 'viewer');
  other = await createUserWithRole((await createOrg('Billing other')).orgId, 'owner');
  propertyId = data<{ id: string }>(await call('POST', '', owner, { name: 'Bill Villas' }), 201).id;
  const type = data<{ id: string }>(await call('POST', at('/unit-types'), owner, { name: 'Room', category: 'room', defaultOccupancy: 2, baseRate: 100_000 }), 201).id;
  for (const u of data<{ id: string; name: string }[]>(await call('POST', at('/units'), owner, { unitTypeId: type, names: Array.from({ length: 20 }, (_, i) => `R${i + 1}`) }), 201)) units[u.name] = u.id;
  const g = await ctx.app.inject({ method: 'POST', url: '/api/v1/guests', headers: owner.headers, payload: { firstName: 'Mona', lastName: 'Khan', phone: '0509991111', email: 'mona@example.test' } });
  guestId = g.json().data.id;
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('before the legal details are filled in', () => {
  it('checks guests out without an invoice, says what is missing and refuses to issue one', async () => {
    const b = await stay('R1');
    data(await pay(b.id, [{ amount: b.total, method: 'cash' }]), 201);
    data(await act(b, 'check-out', { keepPrice: true }));
    expect(await folio(b.id)).toMatchObject({ invoiceId: null, balance: 0, missingForInvoice: ['legalName', 'trn', 'address'] });
    expect((await call('POST', at(`/folios/${b.id}/invoice`), desk)).statusCode).toBe(422);
    data(await call('PATCH', at(''), owner, { address: { line1: '1 Beach Road', city: 'Abu Dhabi' }, taxProfile: { vatRegistered: true, trn: '100000000000003' }, invoiceSettings: { legalName: 'Bill Villas LLC', footerNote: 'Thank you' } }));
    const invoice = data<InvoiceRecord>(await call('POST', at(`/folios/${b.id}/invoice`), desk), 201);
    expect(invoice).toMatchObject({ number: `BV-INV-${year}-00001`, total: b.total, supplier: { legalName: 'Bill Villas LLC', trn: '100000000000003' } });
  });
});

describe('book, check in, extras, part payment, check out, invoice, credit note, refund', () => {
  it('runs the whole chain with every balance right', async () => {
    const b = await book('R2', 0, 2);
    expect(b.total).toBe(210_000);
    data(await act(b, 'check-in'));
    const extra = { name: 'Late check-out', quantity: 1, unitPrice: 50_000, mode: 'per_stay' };
    data(await call('PATCH', at(`/bookings/${b.id}`), desk, { extras: [extra], confirmTotal: 262_500 }));
    data(await pay(b.id, [{ amount: 100_000, method: 'card', reference: 'AUTH 1' }, { amount: 50_000, method: 'cash' }], desk, 'deposit'), 201);
    let f = await folio(b.id);
    expect(f).toMatchObject({ kind: 'booking', status: 'open', total: 262_500, paid: 150_000, balance: 112_500, maxPayment: null });
    expect(f.entries.map((e) => [e.kind, e.amount, e.balance])).toEqual([['room', 200_000, 200_000], ['extra', 50_000, 250_000], ['tax', 12_500, 262_500], ['deposit', -100_000, 162_500], ['deposit', -50_000, 112_500]]);
    expect(f.entries.at(-1)).toMatchObject({ method: 'cash', by: 'front-office user' });

    data(await act(b, 'check-out', { keepPrice: true, balanceReason: 'Pays by transfer' }, owner));
    f = await folio(b.id);
    expect(f).toMatchObject({ balance: 112_500, maxPayment: 112_500 });
    const invoice = await invoiceOf(f.invoiceId!);
    expect(invoice).toMatchObject({ type: 'invoice', customer: { name: 'Mona Khan' }, net: 250_000, vat: 12_500, total: 262_500, paid: 150_000, issueDate: today, dueDate: today, vatSummary: [{ rate: 500, net: 250_000, vat: 12_500 }] });
    expect(invoice.lines.map((l) => [l.quantity, l.unitPrice, l.vatRate, l.vat, l.total])).toEqual([[2, 100_000, 500, 10_000, 210_000], [1, 50_000, 500, 2_500, 52_500]]);
    // A second invoice, a change of price and an undone check-out all need a credit note first.
    expect((await call('POST', at(`/folios/${b.id}/invoice`), desk)).statusCode).toBe(409);
    expect((await act(b, 'undo-check-out', { reason: 'Wrong room' }, owner)).statusCode).toBe(409);

    expect((await pay(b.id, [{ amount: 112_501, method: 'cash' }])).statusCode).toBe(409);
    data(await pay(b.id, [{ amount: 112_500, method: 'bank_transfer' }]), 201);
    // The late check-out fee is taken off the bill, so the guest is in credit.
    expect((await credit(invoice.id, { scope: 'amounts', reason: 'Goodwill', lines: [{ index: 1, amount: 52_501 }] })).statusCode).toBe(422);
    const note = data<InvoiceRecord>(await credit(invoice.id, { scope: 'amounts', reason: 'Fee waived', lines: [{ index: 1, amount: 52_500 }] }), 201);
    expect(note).toMatchObject({ type: 'credit_note', number: `BV-CN-${year}-00001`, invoiceNumber: invoice.number, net: 50_000, vat: 2_500, total: 52_500, reason: 'Fee waived' });
    f = await folio(b.id);
    expect(f).toMatchObject({ credited: 52_500, total: 210_000, balance: -52_500, status: 'open', invoiceId: invoice.id });

    expect((await call('POST', at(`/folios/${b.id}/refunds`), desk, { amount: 52_500, method: 'cash', reason: 'Fee waived' })).statusCode).toBe(403);
    expect((await call('POST', at(`/folios/${b.id}/refunds`), accountant, { amount: 52_501, method: 'cash', reason: 'Fee waived' })).statusCode).toBe(409);
    expect((await call('POST', at(`/folios/${b.id}/refunds`), accountant, { amount: 52_500, method: 'cash', reason: '' })).statusCode).toBe(422);
    f = data(await call('POST', at(`/folios/${b.id}/refunds`), accountant, { amount: 52_500, method: 'cash', reason: 'Fee waived' }), 201);
    expect(f).toMatchObject({ paid: 210_000, balance: 0, status: 'closed' });
    expect(f.entries.slice(-2).map((e) => [e.kind, e.amount, e.balance, e.reason])).toEqual([['credit_note', -52_500, -52_500, 'Fee waived'], ['refund', 52_500, 0, 'Fee waived']]);
    // The invoice itself never changed.
    expect(await invoiceOf(invoice.id)).toMatchObject({ total: 262_500, paid: 150_000, credited: 52_500, cancelled: false, lines: [{ credited: 0 }, { credited: 52_500 }] });
  });

  it('shares discount, other taxes and VAT over the lines to the fils', async () => {
    const tax = data<{ id: string }>(await call('POST', at('/tax-configs'), owner, { name: 'Tourism fee', kind: 'fixed_per_night', value: 1_533, inclusive: false, compound: false, order: 30, appliesTo: ['accommodation'], enabled: true }), 201);
    const b = await book('R3', 0, 3, { discount: { type: 'percent', value: 333, reason: 'Loyal' }, extras: [{ name: 'Breakfast', quantity: 2, unitPrice: 3_333, mode: 'per_night' }] });
    const invoice = data<InvoiceRecord>(await call('POST', at(`/folios/${b.id}/invoice`), desk), 201);
    expect(invoice.total).toBe(b.total);
    expect(invoice.net + invoice.vat).toBe(b.total);
    expect(invoice.lines.map((l) => l.description)).toEqual([expect.stringContaining('R3, '), 'Breakfast', 'Tourism fee']);
    expect(invoice.lines[0]!.discount).toBe(b.pricing.discount!.amount);
    expect(invoice.lines[1]!.quantity).toBe(6);
    for (const l of invoice.lines) expect(l.net + l.vat).toBe(l.total);
    data(await call('PATCH', at(`/tax-configs/${tax.id}`), owner, { enabled: false }));
  });
});

describe('invoices', () => {
  it('locks the price, and a credit note for a wrong invoice frees it for a new one', async () => {
    const b = await book('R4', 0, 1);
    const first = data<InvoiceRecord>(await call('POST', at(`/folios/${b.id}/invoice`), desk), 201);
    expect((await call('PATCH', at(`/bookings/${b.id}`), desk, { departure: day(2) })).statusCode).toBe(409);
    expect((await call('POST', at(`/bookings/${b.id}/cancel`), owner, { reason: 'Changed plans' })).statusCode).toBe(409);
    expect((await call('PATCH', at(`/bookings/${b.id}`), desk, { notes: 'Late arrival' })).statusCode).toBe(200);
    // Now for the company, with its TRN.
    data(await call('PATCH', at(`/folios/${b.id}`), desk, { billTo: { name: 'Acme Trading LLC', trn: '100000000000099', address: 'Dubai' } }));
    expect((await credit(first.id, { scope: 'whole', reason: 'Company name was missing' }, desk)).statusCode).toBe(403);
    data(await credit(first.id, { scope: 'whole', reason: 'Company name was missing' }), 201);
    expect((await credit(first.id, { scope: 'whole', reason: 'Company name was missing' })).statusCode).toBe(409);
    expect(await folio(b.id)).toMatchObject({ balance: b.total, credited: 0, invoiceId: null });
    const second = data<InvoiceRecord>(await call('POST', at(`/folios/${b.id}/invoice`), desk), 201);
    expect(second).toMatchObject({ total: b.total, customer: { name: 'Acme Trading LLC', trn: '100000000000099' } });
    expect(await invoiceOf(first.id)).toMatchObject({ customer: { name: 'Mona Khan' }, cancelled: true, credited: b.total });
  });

  it('keeps an earlier reduction on the invoice that replaces a cancelled one', async () => {
    const b = await book('R5', 0, 2);
    const first = data<InvoiceRecord>(await call('POST', at(`/folios/${b.id}/invoice`), desk), 201);
    data(await credit(first.id, { scope: 'amounts', reason: 'Noise', lines: [{ index: 0, amount: 10_001 }] }), 201);
    const rest = data<InvoiceRecord>(await credit(first.id, { scope: 'whole', reason: 'Wrong address' }), 201);
    expect(rest.total).toBe(b.total - 10_001);
    const second = data<InvoiceRecord>(await call('POST', at(`/folios/${b.id}/invoice`), desk), 201);
    expect(second.total).toBe(b.total - 10_001);
    expect(second.lines).toHaveLength(2);
  });

  it('issues one invoice when two people press the button, and numbers without gaps', async () => {
    const b = await book('R6', 0, 1);
    const both = await Promise.all([1, 2].map(() => call('POST', at(`/folios/${b.id}/invoice`), desk)));
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    const many = await Promise.all(['R7', 'R8', 'R9', 'R10'].map((u) => book(u, 0, 1)));
    await Promise.all(many.map((m) => call('POST', at(`/folios/${m.id}/invoice`), desk).then((r) => data(r, 201))));
    const rows = await runAsSystem(() => Invoice.find({ propertyId: new Types.ObjectId(propertyId), type: 'invoice' }).sort({ sequence: 1 }).lean());
    expect(rows.map((r) => r.sequence)).toEqual(rows.map((_, i) => i + 1));
  });

  it('cannot be edited, not even by code', async () => {
    const row = data<InvoiceSummary[]>(await call('GET', at('/invoices?filter[type]=invoice'), desk))[0]!;
    await runAsSystem(() => Invoice.updateOne({ _id: new Types.ObjectId(row.id) }, { $set: { total: 1, number: 'X', lines: [] } }));
    expect(await invoiceOf(row.id)).toMatchObject({ total: row.total, number: row.number });
    expect((await call('PATCH', at(`/invoices/${row.id}`), owner, { total: 1 })).statusCode).toBe(404);
  });

  it('opens as a PDF through a signed link and goes out by email with the PDF attached', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const boundary = 'x';
    const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="logo.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const up = await ctx.app.inject({ method: 'POST', url: `/api/v1/properties/${propertyId}/logo`, headers: { ...owner.headers, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Readable.from(body) });
    expect(data<{ logoUrl: string }>(up).logoUrl).toContain('/files/');
    const b = await book('R11', 0, 1);
    data(await call('PATCH', at(`/folios/${b.id}`), desk, { billTo: { name: 'منى خان', address: 'Abu Dhabi' } }));
    const invoice = data<InvoiceRecord>(await call('POST', at(`/folios/${b.id}/invoice`), desk), 201);
    expect(invoice.logoUrl).not.toBeNull();
    const { url } = data<{ url: string }>(await call('GET', at(`/invoices/${invoice.id}/pdf-url`), desk));
    const path = url.replace('http://api.test', '');
    const pdf = await ctx.app.inject({ method: 'GET', url: path });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await ctx.app.inject({ method: 'GET', url: path.replace(/signature=./, 'signature=_') })).statusCode).toBe(403);
    const sent = data<InvoiceRecord>(await call('POST', at(`/invoices/${invoice.id}/email`), desk, { to: 'mona@example.test' }));
    expect(sent.emails).toMatchObject([{ to: 'mona@example.test', by: 'front-office user' }]);
    const mail = ctx.mailer.outbox.at(-1)!;
    expect(mail.subject).toContain(invoice.number);
    expect(mail.attachments?.[0]).toMatchObject({ filename: `${invoice.number}.pdf`, contentType: 'application/pdf' });
    expect((await call('GET', at(`/invoices/${invoice.id}`), other)).statusCode).toBe(404);
    expect((await call('GET', at(`/invoices/${invoice.id}`), viewer)).statusCode).toBe(403);
  });

  it('bills a cancellation fee with its VAT taken out', async () => {
    const b = await book('R12', 1, 3);
    data(await call('POST', at(`/bookings/${b.id}/cancel`), owner, { reason: 'Changed plans' }));
    expect((await folio(b.id)).entries.map((e) => [e.kind, e.amount])).toEqual([['cancellation_fee', 105_000]]);
    const invoice = data<InvoiceRecord>(await call('POST', at(`/folios/${b.id}/invoice`), desk), 201);
    expect(invoice).toMatchObject({ net: 100_000, vat: 5_000, total: 105_000 });
  });
});

describe('refunds', () => {
  it('pays back what a shortened stay left in credit, and never more than was paid', async () => {
    const b = await book('R13', 0, 3);
    data(await pay(b.id, [{ amount: b.total, method: 'card', reference: 'AUTH 2' }]), 201);
    data(await act(b, 'check-in'));
    data(await call('PATCH', at(`/bookings/${b.id}`), desk, { departure: day(1), confirmTotal: 105_000 }));
    data(await act(b, 'check-out', { keepPrice: true }));
    expect((await folio(b.id)).balance).toBe(-210_000);
    const due = data<FolioListItem[]>(await call('GET', at('/folios?view=refund_due'), desk));
    expect(due.map((x) => x.id)).toContain(b.id);
    const half = { amount: 210_000, method: 'card', reference: 'RF 1', reason: 'Left early' };
    // Two people paying the same refund out: only one gets through.
    const both = await Promise.all([1, 2].map(() => call('POST', at(`/folios/${b.id}/refunds`), accountant, half)));
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(await folio(b.id)).toMatchObject({ balance: 0, status: 'closed', paid: 105_000 });
    // Taking back a payment recorded by mistake makes the guest owe it again, and must be said out loud.
    const again = { amount: 105_000, method: 'cash', reason: 'Recorded twice' };
    expect((await call('POST', at(`/folios/${b.id}/refunds`), accountant, again)).statusCode).toBe(409);
    expect(data<FolioRecord>(await call('POST', at(`/folios/${b.id}/refunds`), accountant, { ...again, allowOwing: true }), 201).balance).toBe(105_000);
    expect((await call('POST', at(`/folios/${b.id}/refunds`), accountant, { ...again, allowOwing: true })).statusCode).toBe(409);
  });

  it('asks for a reference on card payments', async () => {
    const b = await book('R14', 0, 1);
    expect((await pay(b.id, [{ amount: 100, method: 'card' }])).statusCode).toBe(422);
    expect((await pay(b.id, [{ amount: 100, method: 'city_ledger', reference: 'Acme Trading' }])).statusCode).toBe(201);
    expect((await pay(b.id, [{ amount: 100, method: 'cash' }], viewer)).statusCode).toBe(403);
  });
});

describe('folios without a booking', () => {
  it('opens, edits, pays and invoices a restaurant bill', async () => {
    let f = data<FolioRecord>(await call('POST', at('/folios'), desk, { kind: 'restaurant', name: 'Table 4', lines: [{ name: 'Dinner', quantity: 2, unitPrice: 10_000 }] }), 201);
    expect(f).toMatchObject({ number: `BV-F-${year}-00001`, kind: 'restaurant', total: 21_000, balance: 21_000, maxPayment: 21_000 });
    f = data(await call('PATCH', at(`/folios/${f.id}`), desk, { lines: [{ name: 'Dinner', quantity: 3, unitPrice: 10_000 }] }));
    expect(f.total).toBe(31_500);
    expect((await pay(f.id, [{ amount: 31_501, method: 'cash' }])).statusCode).toBe(409);
    data(await pay(f.id, [{ amount: 31_500, method: 'cash' }]), 201);
    expect(data<InvoiceRecord>(await call('POST', at(`/folios/${f.id}/invoice`), desk), 201)).toMatchObject({ customer: { name: 'Table 4' }, total: 31_500, stay: null });
    expect((await call('PATCH', at(`/folios/${f.id}`), desk, { lines: [] })).statusCode).toBe(409);
    expect(await folio(f.id)).toMatchObject({ status: 'closed' });
    const all = await call('GET', at('/folios?view=all&pageSize=5&page=2'), desk);
    expect(data<FolioListItem[]>(all)).toHaveLength(5);
    expect(data<FolioListItem[]>(await call('GET', at('/folios?view=all&q=table'), desk)).map((x) => x.id)).toEqual([f.id]);
    expect((await call('GET', at('/folios'), viewer)).statusCode).toBe(403);
    expect((await call('GET', at(`/folios/${f.id}`), other)).statusCode).toBe(404);
  });
});

describe('undo', () => {
  it('takes back a check-in of today', async () => {
    const b = await stay('R15', 2);
    expect((await act(b, 'undo-check-in', { reason: 'Wrong guest' }, desk)).statusCode).toBe(403);
    expect((await act(b, 'undo-check-in', { reason: '' }, owner)).statusCode).toBe(422);
    const back = data<BookingRecord>(await act(b, 'undo-check-in', { reason: 'Wrong guest' }, owner));
    expect(back).toMatchObject({ status: 'confirmed', units: [{ stayState: 'expected', stay: null }] });
    expect(data<{ status: string }>(await call('GET', at(`/units/${units.R15}`), owner)).status).toBe('vacant_clean');
    data(await act(b, 'check-in'));
    await runAsSystem(() => Booking.updateOne({ _id: new Types.ObjectId(b.id) }, { $set: { 'units.0.stay.checkedInAt': new Date(Date.now() - 86_400_000) } }));
    expect((await act(b, 'undo-check-in', { reason: 'Wrong guest' }, owner)).statusCode).toBe(409);
  });

  it('takes back a check-out of today with its nights, unless somebody took them', async () => {
    data(await call('PATCH', at(''), owner, { invoiceSettings: { autoIssue: false } }));
    const spend = async () => (await runAsSystem(() => Guest.findById(guestId).select('stayCount totalSpend').lean<{ stayCount: number; totalSpend: number }>()))!;
    const b = await stay('R16', 3);
    data(await pay(b.id, [{ amount: b.total, method: 'cash' }]), 201);
    const before = await spend();
    data(await act(b, 'check-out', { keepPrice: true }));
    expect(await folio(b.id)).toMatchObject({ invoiceId: null });
    const nights = () => runAsSystem(() => UnitNight.countDocuments({ bookingId: new Types.ObjectId(b.id) }));
    expect(await nights()).toBe(0);
    const back = data<BookingRecord>(await act(b, 'undo-check-out', { reason: 'Wrong room' }, owner));
    expect(back).toMatchObject({ status: 'checked_in', units: [{ stayState: 'in_house', stay: { checkedOutAt: null } }] });
    expect(await nights()).toBe(3);
    expect(await spend()).toMatchObject({ stayCount: before.stayCount, totalSpend: before.totalSpend });
    data(await act(b, 'check-out', { keepPrice: true }));
    await book('R16', 1, 2);
    expect((await act(b, 'undo-check-out', { reason: 'Wrong room' }, owner)).statusCode).toBe(409);
    expect(await nights()).toBe(0);
  });
});

describe('lists and reports', () => {
  it('lists outstanding balances with the total', async () => {
    const r = data<OutstandingReport>(await call('GET', at('/reports/outstanding'), accountant));
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.rows.every((x) => x.balance > 0 && x.bookingStatus !== 'confirmed')).toBe(true);
    expect(r.total).toBe(r.rows.reduce((s, x) => s + x.balance, 0));
  });

  it('reports cash in and out per person and method, and shows the front desk only its own', async () => {
    const all = data<CashReport>(await call('GET', at('/reports/cash'), accountant));
    expect(all.ownOnly).toBe(false);
    expect(all.users.map((u) => u.name).sort()).toEqual(['accountant user', 'front-office user']);
    const paidOut = all.users.find((u) => u.userId === accountant.userId)!;
    expect(paidOut.methods.card).toEqual({ in: 0, out: 210_000 });
    for (const m of ['cash', 'card'] as const) expect(all.totals[m].in).toBe(all.users.reduce((s, u) => s + u.methods[m].in, 0));
    const mine = data<CashReport>(await call('GET', at('/reports/cash'), desk));
    expect(mine).toMatchObject({ ownOnly: true });
    expect(mine.users.map((u) => u.userId)).toEqual([desk.userId]);
    expect(data<CashReport>(await call('GET', at(`/reports/cash?date=${day(-1)}`), accountant)).users).toEqual([]);
  });

  it('lists payments across bookings and folios with filters', async () => {
    const refunds = data<PaymentListItem[]>(await call('GET', at('/payments?kind=refund'), desk));
    expect(refunds.length).toBeGreaterThan(1);
    expect(refunds.every((p) => p.kind === 'refund' && p.reason !== '')).toBe(true);
    expect(data<PaymentListItem[]>(await call('GET', at('/payments?q=table'), desk))).toMatchObject([{ folioKind: 'restaurant', amount: 31_500, name: 'Table 4' }]);
    expect(data<PaymentListItem[]>(await call('GET', at(`/payments?to=${day(-1)}`), desk))).toEqual([]);
    expect((await call('GET', at('/payments?method=gold'), desk)).statusCode).toBe(422);
  });

  it('starts a day at midnight at the property', () => {
    expect(startOfDay('2026-12-25', 'Asia/Dubai').toISOString()).toBe('2026-12-24T20:00:00.000Z');
  });
});
