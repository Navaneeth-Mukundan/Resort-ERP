import type { Types } from 'mongoose';
import { addDays, cancellationCharge, daysBetween } from '@resort/shared';
import type { BookingSource, BookingStatus, PaymentMethod } from '@resort/shared';
import { Guest } from '../modules/guests/models';
import { Property } from '../modules/identity/models';
import { writeAudit } from '../modules/audit/service';
import { Folio } from '../modules/billing/models';
import { folioPrice, issueInvoice } from '../modules/billing/service';
import { Booking } from '../modules/bookings/models';
import { asOrg, createBooking, ensureTaxConfigs, findBusy, loadProperty, loadTaxRules, nextSequence, releaseBooking, todayInZone } from '../modules/bookings/service';
import type { BookingRow, Scope } from '../modules/bookings/service';
import { RatePlan, Unit, UnitType } from '../modules/properties/models';
import { runAsSystem } from '../tenancy/context';

/** Small deterministic random generator: the demo data is the same on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SOURCES: [BookingSource, number][] = [
  ['direct', 22],
  ['website', 18],
  ['booking_com', 22],
  ['makemytrip', 8],
  ['airbnb', 8],
  ['phone', 10],
  ['walk_in', 6],
  ['agent', 4],
  ['expedia', 2],
];
const METHODS: PaymentMethod[] = ['card', 'card', 'cash', 'bank_transfer', 'online'];
const NOTES = ['Late arrival after 22:00', 'Celebrating an anniversary', 'Needs a baby cot', 'Early check-in requested', 'Quiet unit away from the pool', 'Airport pickup arranged', 'Allergic to nuts', 'Honeymoon, welcome flowers please', ''];
const OTA: BookingSource[] = ['booking_com', 'makemytrip', 'airbnb', 'expedia'];

/**
 * About 60 days of bookings around today for each property: past stays checked out, guests in house, arrivals today,
 * future bookings, plus some cancellations and no-shows. Prices come from the real pricing engine and the nights are locked
 * like any other booking, so availability stays consistent. Properties that already have bookings are left alone.
 */
export async function seedBookings(orgId: Types.ObjectId, actorId: Types.ObjectId): Promise<number> {
  let created = 0;
  const properties = await runAsSystem(() => Property.find({ orgId }).select('_id').lean<{ _id: Types.ObjectId }[]>());
  for (const [index, p] of properties.entries()) {
    created += await asOrg(orgId, async () => {
      const scope: Scope = { orgId, propertyId: p._id };
      if (await Booking.exists({ propertyId: p._id })) return 0;
      await ensureTaxConfigs(scope);
      return seedProperty(scope, index);
    }, actorId);
  }
  return created;
}

async function seedProperty(scope: Scope, index: number): Promise<number> {
  const property = await loadProperty(scope.propertyId);
  const today = todayInZone(property.timezone);
  const rand = rng(7919 * (index + 1));
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
  const weighted = <T>(items: readonly [T, number][]): T => {
    let r = rand() * items.reduce((s, [, w]) => s + w, 0);
    for (const [item, w] of items) if ((r -= w) <= 0) return item;
    return items[0]![0];
  };

  const [types, units, plans, guests] = await Promise.all([
    UnitType.find({ propertyId: scope.propertyId }).lean<{ _id: Types.ObjectId; name: string; category: string }[]>(),
    Unit.find({ propertyId: scope.propertyId, active: { $ne: false } }).sort({ name: 1 }).lean<{ _id: Types.ObjectId; unitTypeId: Types.ObjectId; maxAdults: number; maxChildren: number }[]>(),
    RatePlan.find({ propertyId: scope.propertyId, active: true }).sort({ createdAt: 1 }).lean<{ _id: Types.ObjectId; unitTypeId: Types.ObjectId; minStay: number; maxStay: number | null }[]>(),
    Guest.find({ blacklisted: false }).select('_id').sort({ _id: 1 }).lean<{ _id: Types.ObjectId }[]>(),
  ]);
  if (units.length === 0 || guests.length === 0) return 0;
  // Spread guests over the two properties without every guest staying everywhere.
  const pool = guests.filter((_, i) => (i + index) % 4 !== 3);

  let count = 0;
  const unitCount = units.length;
  for (let offset = -32; offset <= 30; offset += 1) {
    const arrival = addDays(today, offset);
    const lead = offset <= 0 ? 1 : Math.max(0.45, 1 - offset / 70);
    // More arrivals on weekends and always a handful today, so the saved views have something to show.
    const weekday = new Date(`${arrival}T00:00:00Z`).getUTCDay();
    const base = (unitCount * 0.34) / 3.2;
    let arrivals = Math.round((base + (weekday === 4 || weekday === 5 ? 0.8 : 0) + (rand() - 0.5)) * lead);
    if (offset === 0) arrivals = Math.max(arrivals, 3);
    for (let n = 0; n < arrivals; n += 1) {
      const type = pick(types.filter((t) => units.some((u) => String(u.unitTypeId) === String(t._id))));
      const plan = plans.find((pl) => String(pl.unitTypeId) === String(type._id));
      const stay = type.category === 'villa' ? 2 + Math.floor(rand() * 5) : 1 + Math.floor(rand() * 4);
      const nights = Math.max(plan?.minStay ?? 1, Math.min(stay, plan?.maxStay ?? 30));
      const departure = addDays(arrival, nights);
      const busy = await findBusy(scope, arrival, departure);
      const free = units.filter((u) => String(u.unitTypeId) === String(type._id) && !busy.has(String(u._id)));
      const unit = free[0];
      if (!unit) continue;
      const adults = Math.min(unit.maxAdults ?? 2, 1 + Math.floor(rand() * 2) + (rand() < 0.15 ? 1 : 0));
      const children = (unit.maxChildren ?? 0) > 0 && rand() < 0.3 ? 1 : 0;
      const source = weighted(SOURCES);
      const guestId = pick(pool)._id;
      const discount = rand() < 0.12 ? { type: 'percent' as const, value: pick([500, 1000, 1500]), reason: 'Loyalty discount' } : null;
      const extras = rand() < 0.25 ? [{ name: 'Airport transfer', quantity: 1, unitPrice: 25000, mode: 'per_stay' as const }] : [];

      let row: BookingRow;
      try {
        row = await createBooking(
          scope,
          property,
          {
            arrival,
            departure,
            guestId: String(guestId),
            source,
            units: [{ unitId: String(unit._id), ratePlanId: plan ? String(plan._id) : null, adults, children, customRate: null }],
            extras,
            discount,
            deposit: { amount: 0, received: null },
            notes: pick(NOTES),
            groupName: '',
            acknowledgeBlacklist: false,
          },
          {},
        );
      } catch {
        continue; // a rule said no (for example a block): skip this one
      }
      count += 1;
      await settle(row, today, rand, pick);
    }
  }
  await seedBilling(scope, today);
  return count;
}

/** Tax invoices for the stays that ended in the last two weeks, oldest first, and two bills without a booking. */
async function seedBilling(scope: Scope, today: string): Promise<void> {
  const left = await Booking.find({ propertyId: scope.propertyId, status: 'checked_out', departure: { $gte: addDays(today, -14) } }).sort({ departure: 1, confirmationNo: 1 }).select('departure').lean<{ _id: Types.ObjectId; departure: string }[]>();
  // Bills need the legal details of the seeded properties; a property set up by hand may not have them yet.
  if (!(await Property.exists({ _id: scope.propertyId, 'invoiceSettings.legalName': { $nin: ['', null] }, 'taxProfile.trn': { $nin: ['', null] } }))) return;
  for (const b of left) await issueInvoice(scope, String(b._id), new Date(`${b.departure}T10:45:00+04:00`));
  const taxRules = await loadTaxRules(scope);
  const { code } = await loadProperty(scope.propertyId);
  for (const [kind, name, lines] of [
    ['restaurant', 'Table 7', [{ name: 'Grilled sea bass', quantity: 2, unitPrice: 14500 }, { name: 'Fresh lemonade', quantity: 3, unitPrice: 2800 }]],
    ['walk_in', 'Day guest', [{ name: 'Pool day pass', quantity: 2, unitPrice: 19500 }]],
  ] as const) {
    const pricing = folioPrice(lines, taxRules, today);
    const year = today.slice(0, 4);
    await Folio.create({ ...scope, kind, name, lines: [...lines], number: `${code}-F-${year}-${String(await nextSequence(scope, `folio:${year}`)).padStart(5, '0')}`, date: today, taxRules, pricing, total: pricing.grandTotal, balance: pricing.grandTotal });
  }
}

/** Gives a created booking the status and money of its place in time. */
async function settle(row: BookingRow, today: string, rand: () => number, pick: <T>(items: readonly T[]) => T): Promise<void> {
  const nightsUntil = daysBetween(today, row.arrival);
  let status: BookingStatus = 'confirmed';
  if (row.departure < today || (row.departure === today && rand() < 0.4)) status = 'checked_out';
  else if (row.arrival < today || (row.arrival === today && rand() < 0.3)) status = 'checked_in';

  const roll = rand();
  const lead = 2 + Math.floor(rand() * 40);
  /** Nothing is booked or paid in the future. */
  const past = (at: Date) => new Date(Math.min(at.getTime(), Date.now()));
  const createdAt = past(new Date(`${addDays(row.arrival, -lead)}T${String(8 + Math.floor(rand() * 10)).padStart(2, '0')}:20:00+04:00`));
  const method = pick(METHODS);
  const set: Record<string, unknown> = { createdAt };
  const payments: { kind: 'deposit' | 'payment'; amount: number; method: PaymentMethod; reference: string; at: Date; by: string }[] = [];
  const pay = (kind: 'deposit' | 'payment', amount: number, at: Date) => payments.push({ kind, amount, method, reference: method === 'card' ? `AUTH ${1000 + Math.floor(rand() * 8999)}` : '', at: past(at), by: 'Front desk' });

  let cancelled: { kind: 'cancelled' | 'no_show'; penalty: number } | null = null;
  if (status === 'confirmed' && roll < 0.12) cancelled = { kind: 'cancelled', penalty: 0 };
  else if (status === 'checked_out' && roll < 0.07) cancelled = { kind: 'cancelled', penalty: 0 };
  else if (status !== 'confirmed' && roll > 0.96 && row.arrival < today && status === 'checked_out') cancelled = { kind: 'no_show', penalty: 0 };
  else if (status === 'confirmed' && row.arrival === today && roll > 0.9) cancelled = { kind: 'no_show', penalty: 0 };

  if (cancelled) {
    const charge = cancellationCharge(row.terms, { arrival: row.arrival, nights: row.nights, grandTotal: row.total }, addDays(row.arrival, cancelled.kind === 'no_show' ? 0 : -(rand() < 0.7 ? row.terms.freeUntilDays + 2 : 1)), { noShow: cancelled.kind === 'no_show' });
    const paid = rand() < 0.5 ? Math.round(row.total * 0.3) : 0;
    if (paid) pay('deposit', paid, createdAt);
    const refundDue = Math.max(0, paid - charge.charge);
    set.status = cancelled.kind;
    set.paid = paid;
    set.depositAmount = paid;
    set.balance = charge.charge - paid;
    set.cancellation = { at: past(new Date(createdAt.getTime() + 86_400_000 * Math.max(1, lead - 2))), reason: cancelled.kind === 'no_show' ? 'Did not arrive' : pick(['Change of plans', 'Found another property', 'Flight cancelled', 'Family emergency', 'Travel restrictions']), kind: cancelled.kind, penalty: charge.charge, waived: false, refundDue, settlement: 'refund' };
    await Booking.updateOne({ _id: row._id }, { $set: { ...set, payments } }, { timestamps: false });
    await releaseBooking(row._id);
    await audit(row, cancelled.kind === 'no_show' ? 'booking.no_show' : 'booking.cancel');
    return;
  }

  set.status = status;
  const isOta = OTA.includes(row.source);
  let paid = 0;
  if (status === 'checked_out') {
    paid = rand() < 0.9 ? row.total : Math.round(row.total * (0.5 + rand() * 0.4));
    pay('deposit', Math.round(row.total * 0.3), createdAt);
    if (paid > Math.round(row.total * 0.3)) pay('payment', paid - Math.round(row.total * 0.3), new Date(`${row.departure}T09:30:00+04:00`));
  } else if (status === 'checked_in') {
    const full = rand() < 0.35 || isOta;
    paid = full ? row.total : Math.round(row.total * 0.3);
    pay('deposit', Math.round(row.total * 0.3), createdAt);
    if (full) pay('payment', row.total - Math.round(row.total * 0.3), new Date(`${row.arrival}T15:10:00+04:00`));
  } else if (isOta && rand() < 0.5 && nightsUntil > 0) {
    paid = row.total;
    pay('payment', row.total, createdAt);
  } else if (rand() < 0.55) {
    paid = Math.round(row.total * 0.3);
    pay('deposit', paid, createdAt);
  }
  set.paid = paid;
  set.balance = row.total - paid;
  set.depositAmount = payments.find((p) => p.kind === 'deposit')?.amount ?? Math.round(row.total * 0.3);
  if (status !== 'confirmed') {
    const line = row.units[0]!;
    const by = 'Front desk';
    const leftAt = status === 'checked_out' ? new Date(`${row.departure}T10:40:00+04:00`) : null;
    const stay = { checkedInAt: new Date(`${row.arrival}T15:05:00+04:00`), checkedInBy: by, checkedOutAt: leftAt, checkedOutBy: leftAt ? by : '', leftOn: leftAt ? row.departure : null, keyNumber: '', guestIds: [], moves: [] };
    set.units = [{ ...line, stay }, ...row.units.slice(1)];
    if (leftAt && row.total > paid) set.openBalance = { amount: row.total - paid, reason: 'Guest pays by bank transfer', at: leftAt, by };
    // Later arrivals run after earlier ones, so a unit left and taken again today ends up occupied.
    if (!leftAt || row.departure === today) await Unit.updateOne({ _id: line.unitId }, { $set: { status: leftAt ? 'vacant_dirty' : 'occupied' } });
  }
  await Booking.updateOne({ _id: row._id }, { $set: { ...set, payments } }, { timestamps: false });
  await audit(row, 'booking.create');
}

async function audit(row: BookingRow, action: string): Promise<void> {
  await writeAudit({
    action: 'booking.create',
    entity: 'booking',
    entityId: String(row._id),
    propertyId: String(row.propertyId),
    changes: [{ field: 'confirmationNo', from: null, to: row.confirmationNo }, { field: 'total', from: null, to: row.total }],
  });
  if (action !== 'booking.create') {
    await writeAudit({ action, entity: 'booking', entityId: String(row._id), propertyId: String(row.propertyId), changes: [{ field: 'status', from: 'confirmed', to: action === 'booking.no_show' ? 'no_show' : 'cancelled' }] });
  }
}
