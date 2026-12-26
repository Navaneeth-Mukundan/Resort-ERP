import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import type { TestOrg } from '../../test/helpers';
import { todayInZone } from './service';

let ctx: Awaited<ReturnType<typeof testApp>>;
let A: TestOrg;
let B: TestOrg;
let owner: { headers: { authorization: string } };
let frontOffice: { headers: { authorization: string } };
let viewer: { headers: { authorization: string } };
let otherOwner: { headers: { authorization: string } };
let propertyId = '';
let code = '';
let typeId = '';
let planId = '';
let guestId = '';
const units: { id: string; name: string }[] = [];

type H = { authorization: string };
const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, headers: H, payload?: unknown) =>
  ctx.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const base = () => `/api/v1/properties/${propertyId}`;
const today = todayInZone('Asia/Dubai');
/** Days from today. */
const day = (n: number) => addDays(today, n);

const line = (unitId: string, extra: Record<string, unknown> = {}) => ({ unitId, ratePlanId: planId, adults: 2, children: 0, ...extra });
const book = (arrival: string, departure: string, unitIds: string[], extra: Record<string, unknown> = {}, headers: H = owner.headers) =>
  call('POST', `${base()}/bookings`, headers, { arrival, departure, guestId, source: 'direct', units: unitIds.map((u) => line(u)), ...extra });

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  A = await createOrg('Alpha');
  B = await createOrg('Bravo');
  owner = await createUserWithRole(A.orgId, 'owner');
  frontOffice = await createUserWithRole(A.orgId, 'front-office');
  viewer = await createUserWithRole(A.orgId, 'viewer');
  otherOwner = await createUserWithRole(B.orgId, 'owner');
  const property = (await call('POST', '/api/v1/properties', owner.headers, { name: 'Sea Breeze Villas' })).json().data;
  propertyId = property.id;
  typeId = (await call('POST', `${base()}/unit-types`, owner.headers, { name: 'Villa', category: 'villa', defaultOccupancy: 2, baseRate: 100000 })).json().data.id;
  for (const res of [await call('POST', `${base()}/units`, owner.headers, { unitTypeId: typeId, names: ['V-1', 'V-2', 'V-3'] })]) {
    for (const u of res.json().data as { id: string; name: string }[]) units.push({ id: u.id, name: u.name });
  }
  await call('PATCH', `${base()}/units/${units[0]!.id}`, owner.headers, { maxAdults: 4, maxChildren: 2 });
  planId = (
    await call('POST', `${base()}/rate-plans`, owner.headers, {
      name: 'Standard',
      unitTypeId: typeId,
      baseRate: 100000,
      weekendRate: null,
      weekendDays: [5, 6],
      seasonalOverrides: [],
      minStay: 2,
      maxStay: 14,
      extraAdult: 20000,
      extraChild: 10000,
      mealPlan: 'breakfast',
      cancellation: { policy: 'moderate', freeUntilDays: 3, penaltyNights: 1 },
      active: true,
    })
  ).json().data.id;
  guestId = (await call('POST', '/api/v1/guests', owner.headers, { firstName: 'Layla', lastName: 'Hassan', phone: '0501234567' })).json().data.id;
  code = (await call('GET', `/api/v1/properties/${propertyId}`, owner.headers)).json().data.code;
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('tax settings', () => {
  it('starts with VAT 5% on and the other fees as disabled placeholders', async () => {
    const res = await call('GET', `${base()}/tax-configs`, owner.headers);
    const taxes = res.json().data as { code: string; value: number; enabled: boolean; kind: string }[];
    expect(taxes.filter((t) => t.enabled).map((t) => [t.code, t.value, t.kind])).toEqual([['vat', 500, 'percentage']]);
    expect(taxes.filter((t) => !t.enabled).map((t) => t.code).sort()).toEqual(['municipality_fee', 'service_charge', 'tourism_fee']);
    expect(taxes).toHaveLength(4);
  });

  it('lets a manager edit a tax, and keeps front office read-only', async () => {
    const taxes = (await call('GET', `${base()}/tax-configs`, owner.headers)).json().data as { id: string; code: string }[];
    const service = taxes.find((t) => t.code === 'service_charge')!;
    expect((await call('PATCH', `${base()}/tax-configs/${service.id}`, frontOffice.headers, { value: 1000 })).statusCode).toBe(403);
    expect((await call('PATCH', `${base()}/tax-configs/${service.id}`, owner.headers, { compound: true, inclusive: true })).statusCode).toBe(422);
    const res = await call('PATCH', `${base()}/tax-configs/${service.id}`, owner.headers, { value: 1000, enabled: true });
    expect(res.statusCode).toBe(200);
    // Service charge 10% is charged before VAT, which compounds on it.
    const quote = await call('POST', `${base()}/bookings/quote`, owner.headers, { arrival: day(40), departure: day(42), units: [line(units[0]!.id)] });
    const b = quote.json().data.breakdown;
    expect(b.taxes.map((t: { name: string }) => t.name)).toEqual(['Service charge', 'VAT']);
    expect(b.taxes[0].amount).toBe(20000);
    expect(b.taxes[1].amount).toBe(Math.round((200000 + 20000) * 0.05));
    await call('PATCH', `${base()}/tax-configs/${service.id}`, owner.headers, { value: 0, enabled: false });
  });
});

describe('availability and quotes', () => {
  it('lists free units by type with live plan prices', async () => {
    const res = await call('GET', `${base()}/availability?arrival=${day(20)}&departure=${day(23)}&adults=2&children=0`, frontOffice.headers);
    expect(res.statusCode).toBe(200);
    const type = res.json().data.types[0];
    expect(type.freeUnits).toHaveLength(3);
    expect(type.plans[0]).toMatchObject({ name: 'Standard', stayOk: true, mealPlan: 'breakfast' });
    expect(type.plans[0].nightly).toHaveLength(3);
    expect(type.plans[0].total).toBe(type.plans[0].nightly.reduce((s: number, n: { rate: number }) => s + n.rate, 0));
  });

  it('flags stays below the minimum and hides units that are too small for the party', async () => {
    const one = await call('GET', `${base()}/availability?arrival=${day(20)}&departure=${day(21)}&adults=2`, owner.headers);
    expect(one.json().data.types[0].plans[0].stayOk).toBe(false);
    const kids = await call('GET', `${base()}/availability?arrival=${day(20)}&departure=${day(23)}&adults=2&children=2`, owner.headers);
    expect(kids.json().data.types[0].freeUnits.map((u: { name: string }) => u.name)).toEqual(['V-1']);
  });

  it('quotes a full breakdown with VAT, extras and a discount', async () => {
    const res = await call('POST', `${base()}/bookings/quote`, owner.headers, {
      arrival: day(20),
      departure: day(22),
      units: [line(units[0]!.id, { adults: 3 })],
      extras: [{ name: 'Airport transfer', quantity: 1, unitPrice: 15000, mode: 'per_stay' }],
      discount: { type: 'percent', value: 1000, reason: 'Repeat guest' },
    });
    expect(res.statusCode).toBe(200);
    const b = res.json().data.breakdown;
    // Two nights; one extra adult at 20,000 a night. Weekend nights may cost the same here (no weekend rate).
    expect(b.accommodationTotal).toBe(2 * 100000 + 2 * 20000);
    expect(b.discount.amount).toBe(24000);
    expect(b.netTotal).toBe(240000 - 24000 + 15000);
    expect(b.exclusiveTaxTotal).toBe(Math.round(b.netTotal * 0.05));
    expect(b.grandTotal).toBe(b.netTotal + b.exclusiveTaxTotal);
  });

  it('rejects a stay shorter than the plan minimum and too many guests, naming the field', async () => {
    const short = await call('POST', `${base()}/bookings/quote`, owner.headers, { arrival: day(20), departure: day(21), units: [line(units[0]!.id)] });
    expect(short.statusCode).toBe(422);
    expect(short.json().error.fields['units.0.ratePlanId']).toMatch(/at least 2 nights/);
    const crowd = await call('POST', `${base()}/bookings/quote`, owner.headers, { arrival: day(20), departure: day(23), units: [line(units[0]!.id, { adults: 9 })] });
    expect(crowd.json().error.fields['units.0.adults']).toMatch(/at most 4 adults/);
  });
});

describe('create', () => {
  it('numbers bookings in sequence per property and year', async () => {
    const first = await book(day(60), day(62), [units[0]!.id]);
    const second = await book(day(60), day(63), [units[1]!.id]);
    expect(first.statusCode).toBe(201);
    const year = new Date().getFullYear();
    const n1 = first.json().data.confirmationNo as string;
    const n2 = second.json().data.confirmationNo as string;
    expect(n1).toMatch(new RegExp(`^${code}-${year}-\\d{5}$`));
    expect(Number(n2.slice(-5))).toBe(Number(n1.slice(-5)) + 1);
    expect(first.json().data).toMatchObject({ status: 'confirmed', nights: 2, balance: first.json().data.total, paid: 0 });
  });

  it('takes a deposit received at booking and shows the balance', async () => {
    const res = await book(day(70), day(72), [units[0]!.id], { deposit: { amount: 100000, received: { method: 'card', reference: 'AUTH 4411' } } });
    const b = res.json().data;
    expect(b.paid).toBe(100000);
    expect(b.balance).toBe(b.total - 100000);
    expect(b.payments[0]).toMatchObject({ kind: 'deposit', amount: 100000, method: 'card', reference: 'AUTH 4411' });
  });

  it('books several units as one group with a combined price', async () => {
    const res = await book(day(80), day(83), [units[0]!.id, units[1]!.id, units[2]!.id], { groupName: 'Al Mazrouei wedding party' });
    expect(res.statusCode).toBe(201);
    const b = res.json().data;
    expect(b.units).toHaveLength(3);
    expect(b.groupName).toBe('Al Mazrouei wedding party');
    expect(b.pricing.units).toHaveLength(3);
    expect(b.total).toBe(Math.round(3 * 3 * 100000 * 1.05));
  });

  it('refuses the same unit twice in one booking and unknown guests', async () => {
    expect((await book(day(90), day(92), [units[0]!.id, units[0]!.id])).statusCode).toBe(422);
    const res = await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(90), departure: day(92), guestId: '0'.repeat(24), units: [line(units[0]!.id)] });
    expect(res.statusCode).toBe(422);
  });

  it('warns before booking a blacklisted guest and books only when confirmed', async () => {
    const bad = (await call('POST', '/api/v1/guests', owner.headers, { firstName: 'Anton', lastName: 'Brandt' })).json().data.id;
    await call('POST', `/api/v1/guests/${bad}/blacklist`, owner.headers, { reason: 'Damaged the villa' });
    const payload = { arrival: day(100), departure: day(102), guestId: bad, units: [line(units[0]!.id)] };
    const refused = await call('POST', `${base()}/bookings`, owner.headers, payload);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.message).toMatch(/Damaged the villa/);
    const allowed = await call('POST', `${base()}/bookings`, owner.headers, { ...payload, acknowledgeBlacklist: true });
    expect(allowed.statusCode).toBe(201);
  });

  it('is limited by permission and by organization', async () => {
    expect((await book(day(110), day(112), [units[0]!.id], {}, viewer.headers)).statusCode).toBe(403);
    expect((await call('GET', `${base()}/bookings`, viewer.headers)).statusCode).toBe(200);
    expect((await call('GET', `${base()}/bookings`, otherOwner.headers)).statusCode).toBe(404);
  });
});

describe('double booking', () => {
  it('rejects overlapping dates on the same unit but allows back-to-back stays', async () => {
    const a = await book(day(120), day(123), [units[2]!.id]);
    expect(a.statusCode).toBe(201);
    const overlap = await book(day(122), day(125), [units[2]!.id]);
    expect(overlap.statusCode).toBe(409);
    expect(overlap.json().error.fields['units.0.unitId']).toMatch(/V-3 is already booked/);
    const inside = await book(day(121), day(122), [units[2]!.id], { units: [line(units[2]!.id, { ratePlanId: null })] });
    expect(inside.statusCode).toBe(409);
    // Departure day of one stay is the arrival day of the next.
    expect((await book(day(123), day(125), [units[2]!.id])).statusCode).toBe(201);
    expect((await book(day(118), day(120), [units[2]!.id])).statusCode).toBe(201);
  });

  it('lets exactly one of many simultaneous requests win', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => book(day(200), day(204), [units[1]!.id])));
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(9);
    const list = await call('GET', `${base()}/bookings?arrivalFrom=${day(200)}&arrivalTo=${day(200)}`, owner.headers);
    expect(list.json().meta.total).toBe(1);
  });

  it('lets overlapping group requests collide without leaving half a booking behind', async () => {
    const [x, y] = await Promise.all([
      book(day(210), day(212), [units[0]!.id, units[1]!.id]),
      book(day(210), day(212), [units[1]!.id, units[2]!.id]),
    ]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([201, 409]);
    // The loser took nothing: the unit only the loser wanted is still free.
    const loserOnly = x.statusCode === 201 ? units[2]!.id : units[0]!.id;
    expect((await book(day(210), day(212), [loserOnly])).statusCode).toBe(201);
  });

  it('keeps out-of-order units off the market, and refuses a block over a booking', async () => {
    await call('POST', `${base()}/units/${units[0]!.id}/blocks`, owner.headers, { from: day(300), to: day(305), reason: 'Pool repair' });
    const blocked = await book(day(303), day(306), [units[0]!.id]);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.fields['units.0.unitId']).toMatch(/out of order/);
    const avail = await call('GET', `${base()}/availability?arrival=${day(303)}&departure=${day(306)}`, owner.headers);
    expect(avail.json().data.types[0].freeUnits.map((u: { name: string }) => u.name)).not.toContain('V-1');
    // A stay ending on the first blocked day is fine; the night of the last blocked day is not free either.
    expect((await book(day(298), day(300), [units[0]!.id])).statusCode).toBe(201);
    const clash = await call('POST', `${base()}/units/${units[0]!.id}/blocks`, owner.headers, { from: day(298), to: day(299), reason: 'Painting' });
    expect(clash.statusCode).toBe(409);
  });

  it('frees the unit again after a cancellation', async () => {
    const first = await book(day(400), day(403), [units[1]!.id]);
    expect((await book(day(400), day(403), [units[1]!.id])).statusCode).toBe(409);
    const cancel = await call('POST', `${base()}/bookings/${first.json().data.id}/cancel`, owner.headers, { reason: 'Guest changed plans' });
    expect(cancel.statusCode).toBe(200);
    expect((await book(day(400), day(403), [units[1]!.id])).statusCode).toBe(201);
  });
});

describe('modify', () => {
  it('previews the price difference, then saves new dates', async () => {
    const created = (await book(day(500), day(502), [units[0]!.id])).json().data;
    const preview = await call('POST', `${base()}/bookings/${created.id}/preview-change`, owner.headers, { departure: day(504) });
    expect(preview.statusCode).toBe(200);
    const p = preview.json().data;
    expect(p.before.nights).toBe(2);
    expect(p.after.nights).toBe(4);
    expect(p.difference).toBe(p.after.grandTotal - p.before.grandTotal);
    expect(p.difference).toBe(Math.round(2 * 100000 * 1.05));
    expect(p.conflicts).toEqual([]);
    const saved = await call('PATCH', `${base()}/bookings/${created.id}`, owner.headers, { departure: day(504), notes: 'Late arrival', confirmTotal: p.after.grandTotal });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data).toMatchObject({ nights: 4, departure: day(504), notes: 'Late arrival', total: p.after.grandTotal });
    // The extra nights are now held.
    expect((await book(day(503), day(505), [units[0]!.id])).statusCode).toBe(409);
  });

  it('moves a booking to another unit, giving the old one back', async () => {
    const created = (await book(day(520), day(522), [units[0]!.id])).json().data;
    const moved = await call('PATCH', `${base()}/bookings/${created.id}`, owner.headers, { units: [line(units[2]!.id)] });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().data.units[0].unitName).toBe('V-3');
    expect((await book(day(520), day(522), [units[0]!.id])).statusCode).toBe(201);
    expect((await book(day(520), day(522), [units[2]!.id])).statusCode).toBe(409);
  });

  it('shows conflicts in the preview and refuses to save them', async () => {
    const a = (await book(day(540), day(542), [units[0]!.id])).json().data;
    await book(day(542), day(545), [units[0]!.id]);
    const preview = await call('POST', `${base()}/bookings/${a.id}/preview-change`, owner.headers, { departure: day(544) });
    expect(preview.json().data.conflicts).toEqual([{ unitId: units[0]!.id, unitName: 'V-1', reason: 'booked' }]);
    expect((await call('PATCH', `${base()}/bookings/${a.id}`, owner.headers, { departure: day(544) })).statusCode).toBe(409);
    const unchanged = (await call('GET', `${base()}/bookings/${a.id}`, owner.headers)).json().data;
    expect(unchanged.departure).toBe(day(542));
  });

  it('keeps the agreed rate and refuses to change a cancelled booking', async () => {
    const created = (await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(560), departure: day(562), guestId, units: [line(units[1]!.id, { customRate: 80000 })] })).json().data;
    expect(created.pricing.units[0].nights.every((n: { source: string }) => n.source === 'custom')).toBe(true);
    const longer = await call('PATCH', `${base()}/bookings/${created.id}`, owner.headers, { departure: day(563), units: [line(units[1]!.id, { customRate: 80000 })], confirmTotal: Math.round(240000 * 1.05) });
    expect(longer.statusCode, longer.body).toBe(200);
    expect(longer.json().data.pricing.accommodationTotal).toBe(240000);
    await call('POST', `${base()}/bookings/${created.id}/cancel`, owner.headers, { reason: 'No longer travelling' });
    expect((await call('PATCH', `${base()}/bookings/${created.id}`, owner.headers, { notes: 'x' })).statusCode).toBe(409);
  });
});

describe('cancel, no-show and duplicate', () => {
  it('cancels free of charge before the policy deadline and returns the deposit', async () => {
    const b = (await book(day(600), day(603), [units[0]!.id], { deposit: { amount: 50000, received: { method: 'cash', reference: '' } } })).json().data;
    const preview = (await call('GET', `${base()}/bookings/${b.id}/cancellation-preview`, owner.headers)).json().data;
    expect(preview).toMatchObject({ free: true, charge: 0, refundDue: 50000, stillOwed: 0, paid: 50000 });
    const res = await call('POST', `${base()}/bookings/${b.id}/cancel`, owner.headers, { reason: 'Flights cancelled', settlement: 'credit' });
    expect(res.json().data).toMatchObject({ status: 'cancelled', cancellation: { penalty: 0, refundDue: 50000, settlement: 'credit', kind: 'cancelled' } });
  });

  it('charges the penalty nights when cancelling inside the free window, and lets a manager waive it', async () => {
    const b = (await book(day(1), day(4), [units[0]!.id])).json().data;
    const preview = (await call('GET', `${base()}/bookings/${b.id}/cancellation-preview`, owner.headers)).json().data;
    expect(preview.free).toBe(false);
    expect(preview.charge).toBe(Math.round(b.total / 3));
    expect(preview.stillOwed).toBe(preview.charge);
    const res = await call('POST', `${base()}/bookings/${b.id}/cancel`, owner.headers, { reason: 'Guest ill' });
    expect(res.json().data.cancellation.penalty).toBe(preview.charge);
    expect(res.json().data.balance).toBe(preview.charge);

    const w = (await book(day(1), day(4), [units[1]!.id])).json().data;
    const waived = await call('POST', `${base()}/bookings/${w.id}/cancel`, owner.headers, { reason: 'Goodwill', waivePenalty: true });
    expect(waived.json().data.cancellation).toMatchObject({ penalty: 0, waived: true });
  });

  it('cannot cancel twice, and a viewer cannot cancel', async () => {
    const b = (await book(day(650), day(653), [units[0]!.id])).json().data;
    expect((await call('POST', `${base()}/bookings/${b.id}/cancel`, viewer.headers, { reason: 'test test' })).statusCode).toBe(403);
    await call('POST', `${base()}/bookings/${b.id}/cancel`, owner.headers, { reason: 'First time' });
    expect((await call('POST', `${base()}/bookings/${b.id}/cancel`, owner.headers, { reason: 'Second time' })).statusCode).toBe(409);
  });

  it('marks a no-show only once arrival has come, charging the penalty, and frees the unit', async () => {
    const future = (await book(day(700), day(702), [units[0]!.id])).json().data;
    expect((await call('POST', `${base()}/bookings/${future.id}/no-show`, owner.headers, {})).statusCode).toBe(409);
    const b = (await book(day(0), day(2), [units[2]!.id])).json().data;
    const res = await call('POST', `${base()}/bookings/${b.id}/no-show`, owner.headers, {});
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ status: 'no_show', cancellation: { kind: 'no_show', penalty: Math.round(b.total / 2) } });
    expect((await book(day(0), day(2), [units[2]!.id])).statusCode).toBe(201);
  });

  it('duplicates a booking for new dates, moving to a free unit of the same type when needed', async () => {
    const src = (await book(day(800), day(802), [units[0]!.id], { notes: 'Anniversary', groupName: '' })).json().data;
    await book(day(900), day(902), [units[0]!.id]);
    const copy = await call('POST', `${base()}/bookings/${src.id}/duplicate`, owner.headers, { arrival: day(900), departure: day(902) });
    expect(copy.statusCode).toBe(201);
    const c = copy.json().data;
    expect(c.id).not.toBe(src.id);
    expect(c.confirmationNo).not.toBe(src.confirmationNo);
    expect(c.units[0].unitName).not.toBe('V-1');
    expect(c).toMatchObject({ notes: 'Anniversary', status: 'confirmed', paid: 0, guest: { id: guestId } });
    const strict = await call('POST', `${base()}/bookings/${src.id}/duplicate`, owner.headers, { arrival: day(900), departure: day(902), autoAssign: false });
    expect(strict.statusCode).toBe(409);
  });
});

describe('payments, list and activity', () => {
  it('records a payment against the balance', async () => {
    const b = (await book(day(1000), day(1002), [units[0]!.id])).json().data;
    const res = await call('POST', `${base()}/folios/${b.id}/payments`, frontOffice.headers, { parts: [{ amount: 50000, method: 'bank_transfer', reference: 'TRX-9' }] });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ paid: 50000, balance: b.total - 50000 });
    expect((await call('POST', `${base()}/folios/${b.id}/payments`, viewer.headers, { parts: [{ amount: 1, method: 'cash' }] })).statusCode).toBe(403);
  });

  it('lists with search by name, phone and confirmation number, and filters', async () => {
    const all = await call('GET', `${base()}/bookings?pageSize=100`, owner.headers);
    expect(all.json().meta.total).toBeGreaterThan(10);
    const sample = all.json().data[0];
    expect(sample).toMatchObject({ guestName: 'Layla Hassan', guestPhone: '+971501234567' });
    for (const q of ['layla', 'hassan lay', '501234567', sample.confirmationNo.toLowerCase()]) {
      const res = await call('GET', `${base()}/bookings?q=${encodeURIComponent(q)}&pageSize=5`, owner.headers);
      expect(res.json().meta.total, q).toBeGreaterThan(0);
    }
    expect((await call('GET', `${base()}/bookings?q=zzzz`, owner.headers)).json().meta.total).toBe(0);
    const cancelled = await call('GET', `${base()}/bookings?filter[status]=cancelled&pageSize=100`, owner.headers);
    expect(cancelled.json().data.every((b: { status: string }) => b.status === 'cancelled')).toBe(true);
    const range = await call('GET', `${base()}/bookings?arrivalFrom=${day(80)}&arrivalTo=${day(80)}`, owner.headers);
    expect(range.json().data.map((b: { groupName: string }) => b.groupName)).toEqual(['Al Mazrouei wedding party']);
    const bySort = await call('GET', `${base()}/bookings?sort=arrival:asc&pageSize=100`, owner.headers);
    const arrivals = bySort.json().data.map((b: { arrival: string }) => b.arrival);
    expect(arrivals).toEqual([...arrivals].sort());
  });

  it('serves the saved views with counts', async () => {
    const views = (await call('GET', `${base()}/bookings/views`, owner.headers)).json().data;
    expect(views.today).toBe(today);
    expect(views.counts.cancelled).toBeGreaterThan(0);
    expect(views.counts.unpaid).toBeGreaterThan(0);
    const arrivals = await call('GET', `${base()}/bookings?view=arrivals_today&pageSize=100`, owner.headers);
    expect(arrivals.json().meta.total).toBe(views.counts.arrivals_today);
    expect(arrivals.json().data.every((b: { arrival: string; status: string }) => b.arrival === today && b.status === 'confirmed')).toBe(true);
    const unpaid = await call('GET', `${base()}/bookings?view=unpaid&pageSize=100`, owner.headers);
    expect(unpaid.json().data.every((b: { balance: number }) => b.balance > 0)).toBe(true);
    // A cancelled booking is listed only while its fee is still owed.
    expect(unpaid.json().data.filter((b: { status: string }) => b.status === 'cancelled').every((b: { balance: number }) => b.balance > 0)).toBe(true);
  });

  it('keeps an activity timeline of what happened', async () => {
    const b = (await book(day(1100), day(1102), [units[0]!.id])).json().data;
    await call('PATCH', `${base()}/bookings/${b.id}`, frontOffice.headers, { notes: 'Needs a baby cot' });
    await call('POST', `${base()}/bookings/${b.id}/cancel`, owner.headers, { reason: 'Changed plans' });
    const rows = (await call('GET', `${base()}/bookings/${b.id}/activity`, viewer.headers)).json().data as { action: string; actor: string; changes: { field: string }[] }[];
    expect(rows.map((r) => r.action)).toEqual(['booking.cancel', 'booking.update', 'booking.create']);
    expect(rows[1]!.changes.map((c) => c.field)).toContain('notes');
    expect(rows[0]!.actor).toBe('owner user');
  });

  it('returns 404 for a booking of another property or organization', async () => {
    const b = (await book(day(1200), day(1202), [units[0]!.id])).json().data;
    const elsewhere = (await call('POST', '/api/v1/properties', otherOwner.headers, { name: 'Else Where' })).json().data.id;
    expect((await call('GET', `/api/v1/properties/${elsewhere}/bookings/${b.id}`, otherOwner.headers)).statusCode).toBe(404);
  });
});
