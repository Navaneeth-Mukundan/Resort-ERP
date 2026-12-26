import { Types } from 'mongoose';
import {
  DEFAULT_TAX_CONFIGS,
  DEFAULT_TIMEZONE,
  addDays,
  confirmationNumber,
  daysBetween,
  eachDay,
  optionsOf,
  priceBooking,
  priceUnit,
} from '@resort/shared';
import type {
  AffectedBooking,
  AvailabilityResult,
  AvailabilityType,
  BookingListItem,
  BookingRecord,
  BookingStatus,
  BusinessDay,
  CancellationTerms,
  CreateBookingInput,
  PlanSnapshot,
  PriceBreakdown,
  PricingPlan,
  PropertyOptions,
  QuoteBookingInput,
  StayState,
  TaxRule,
} from '@resort/shared';
import { AppError, invalid, notFound } from '../../core/errors';
import { requireOrgContext, runAsSystem, runWithTenant } from '../../tenancy/context';
import { withDeleted } from '../../tenancy/plugin';
import { Guest } from '../guests/models';
import { Property, User } from '../identity/models';
import { RateOverride, RatePlan, Unit, UnitBlock, UnitType } from '../properties/models';
import type { RatePlanDoc, UnitDoc, UnitTypeDoc } from '../properties/models';
import { Booking, Counter, TaxConfig, UnitNight } from './models';
import type { BookingDoc, BookingLineDoc, StayDoc } from './models';
import { Invoice } from '../billing/models';
import { businessDay } from '../night-audit/business-day';

type Row<T> = T & { _id: Types.ObjectId };
export type BookingRow = Row<BookingDoc>;

/** Where a booking lives. The tenancy plugin enforces it again on every query and write. */
export interface Scope {
  orgId: Types.ObjectId;
  propertyId: Types.ObjectId;
}

export const DEFAULT_TERMS: CancellationTerms = { policy: 'flexible', freeUntilDays: 2, penaltyNights: 1 };

const POLICY_STRICTNESS = { flexible: 0, moderate: 1, strict: 2, non_refundable: 3 } as const;

/** The strictest terms among the plans of a booking (a group is bound by its least flexible unit). */
export function strictestTerms(all: CancellationTerms[]): CancellationTerms {
  if (all.length === 0) return DEFAULT_TERMS;
  return all.reduce((a, b) => {
    const diff = POLICY_STRICTNESS[b.policy] - POLICY_STRICTNESS[a.policy];
    if (diff !== 0) return diff > 0 ? b : a;
    if (b.freeUntilDays !== a.freeUntilDays) return b.freeUntilDays > a.freeUntilDays ? b : a;
    return b.penaltyNights > a.penaltyNights ? b : a;
  });
}

const oid = (id: string | Types.ObjectId): Types.ObjectId => (typeof id === 'string' ? new Types.ObjectId(id) : id);

/** The signed-in person, as recorded next to what they did. */
export async function actor(): Promise<{ by: string; userId: Types.ObjectId | null }> {
  const { userId } = requireOrgContext();
  const user = userId ? await User.findOne({ _id: new Types.ObjectId(userId) }).select('name').lean<{ name: string }>() : null;
  return { by: user?.name ?? 'Staff', userId: userId ? new Types.ObjectId(userId) : null };
}
export const actorName = async (): Promise<string> => (await actor()).by;

/** Guests whose name, email or phone matches every word of a search. */
export async function guestIdsMatching(q: string): Promise<Types.ObjectId[]> {
  const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
  const guestFilter = words.map((w) => {
    const rx = new RegExp(escape(w), 'i');
    const digits = w.replace(/\D/g, '');
    return { $or: [{ firstName: rx }, { lastName: rx }, { email: rx }, ...(digits.length >= 3 ? [{ phone: new RegExp(escape(digits)) }] : [])] };
  });
  return (await Guest.find({ $and: guestFilter }).select('_id').limit(200).lean<{ _id: Types.ObjectId }[]>()).map((g) => g._id);
}

// ---------------------------------------------------------------------------
// Tax settings
// ---------------------------------------------------------------------------

/** Creates the default tax rules (VAT on, the rest disabled placeholders) for a property that has none yet. */
export async function ensureTaxConfigs(scope: Scope): Promise<void> {
  const existing = await withDeleted(TaxConfig.countDocuments({ propertyId: scope.propertyId }));
  if (existing > 0) return;
  await TaxConfig.insertMany(DEFAULT_TAX_CONFIGS.map((c) => ({ ...c, orgId: scope.orgId, propertyId: scope.propertyId })));
}

export async function loadTaxRules(scope: Scope): Promise<TaxRule[]> {
  await ensureTaxConfigs(scope);
  const rows = await TaxConfig.find({ propertyId: scope.propertyId }).sort({ order: 1 }).lean<Row<{ name: string; kind: TaxRule['kind']; value: number; inclusive: boolean; compound: boolean; order: number; appliesTo: TaxRule['appliesTo']; enabled: boolean }>[]>();
  return rows.map((r) => ({ id: String(r._id), name: r.name, kind: r.kind, value: r.value, inclusive: r.inclusive, compound: r.compound, order: r.order, appliesTo: r.appliesTo, enabled: r.enabled }));
}

// ---------------------------------------------------------------------------
// Pricing a stay
// ---------------------------------------------------------------------------

export interface StayInput {
  arrival: string;
  departure: string;
  units: { unitId: string; ratePlanId: string | null; adults: number; children: number; customRate?: number | null; arrival?: string | undefined; departure?: string | undefined }[];
  extras?: QuoteBookingInput['extras'];
  discount?: { type: 'percent' | 'fixed'; value: number; reason?: string } | null;
}

export interface ResolvedLine {
  unit: Row<UnitDoc>;
  type: Row<UnitTypeDoc>;
  /** The plan as priced now: the live plan, or the booking's own snapshot when the plan was disabled or removed. */
  plan: PlanSnapshot | null;
  planId: Types.ObjectId | null;
  arrival: string;
  departure: string;
  adults: number;
  children: number;
  customRate: number | null;
}

export interface ResolvedStay {
  price: PriceBreakdown;
  /** Terms of the plans as they stand now (the strictest if the units differ). */
  terms: CancellationTerms;
  lines: ResolvedLine[];
  taxRules: TaxRule[];
  /** Nights priced from the plans; the rest were reused from the booking's snapshot. */
  changedNights: number;
}

const typeFallbackPlan = (type: UnitTypeDoc): PricingPlan => ({
  baseRate: type.baseRate,
  weekendRate: null,
  weekendDays: [],
  seasonalOverrides: [],
  extraAdult: 0,
  extraChild: 0,
});

const planPricing = (plan: RatePlanDoc): PricingPlan => ({
  baseRate: plan.baseRate,
  weekendRate: plan.weekendRate ?? null,
  weekendDays: plan.weekendDays ?? [5, 6],
  seasonalOverrides: (plan.seasonalOverrides ?? []).map((s) => ({ name: s.name, from: s.from, to: s.to, rate: s.rate, weekendRate: s.weekendRate ?? null })),
  extraAdult: plan.extraAdult ?? 0,
  extraChild: plan.extraChild ?? 0,
});

const planTerms = (plan: RatePlanDoc | null): CancellationTerms =>
  plan ? { policy: plan.cancellation?.policy ?? 'flexible', freeUntilDays: plan.cancellation?.freeUntilDays ?? 2, penaltyNights: plan.cancellation?.penaltyNights ?? 1 } : DEFAULT_TERMS;

/** A plan as stored on the booking line. */
export const snapshotOf = (plan: RatePlanDoc): PlanSnapshot => ({
  name: plan.name,
  mealPlan: plan.mealPlan ?? 'room_only',
  minStay: plan.minStay ?? 1,
  maxStay: plan.maxStay ?? null,
  cancellation: planTerms(plan),
  pricing: planPricing(plan),
});

async function manualRatesFor(scope: Scope, typeIds: Types.ObjectId[], arrival: string, departure: string): Promise<Map<string, Record<string, number>>> {
  const rows = await RateOverride.find({ propertyId: scope.propertyId, unitTypeId: { $in: typeIds }, date: { $gte: arrival, $lt: departure } }).lean<{ unitTypeId: Types.ObjectId; date: string; rate: number }[]>();
  const map = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const key = String(r.unitTypeId);
    map.set(key, { ...(map.get(key) ?? {}), [r.date]: r.rate });
  }
  return map;
}

/** Each unit's own stay: the dates on the line, else the booking's. */
export const datedLines = <U extends { arrival?: string | undefined; departure?: string | undefined }>(stay: { arrival: string; departure: string; units: U[] }): (U & { arrival: string; departure: string })[] =>
  stay.units.map((u) => ({ ...u, arrival: u.arrival ?? stay.arrival, departure: u.departure ?? stay.departure }));

export interface ResolveOptions {
  /** The booking being changed: its nights keep their price, its plans and units stay usable, its tax rules apply. */
  existing?: BookingRow;
}

/**
 * Loads units, rate plans, manual prices and tax rules, checks the stay against them (capacity, minimum and
 * maximum stay, duplicates) and runs the pricing engine. When an existing booking is given, nights it already has
 * keep their agreed price and only new nights are priced from the plans.
 */
export async function resolveStay(scope: Scope, stay: StayInput, options: ResolveOptions = {}): Promise<ResolvedStay> {
  const fields: Record<string, string> = {};
  const unitIds = stay.units.map((u) => u.unitId);
  if (new Set(unitIds).size !== unitIds.length) throw invalid({ units: 'A unit can only be added once' });
  const dated = datedLines(stay);
  dated.forEach((u, i) => {
    if (daysBetween(u.arrival, u.departure) < 1) fields[`units.${i}.departure`] = 'The departure must be after the arrival';
  });
  if (Object.keys(fields).length > 0) throw invalid(fields);
  const earliest = dated.reduce((m, u) => (u.arrival < m ? u.arrival : m), dated[0]!.arrival);
  const latest = dated.reduce((m, u) => (u.departure > m ? u.departure : m), dated[0]!.departure);

  const existing = options.existing;
  const oldLines = new Map((existing?.units ?? []).map((l) => [String(l.unitId), l]));
  const oldPricing = new Map((existing?.pricing?.units ?? []).map((u) => [u.key, u]));

  const units = await Unit.find({ propertyId: scope.propertyId, _id: { $in: unitIds.map(oid) } }).lean<Row<UnitDoc>[]>();
  const unitMap = new Map(units.map((u) => [String(u._id), u]));
  // A booked unit is priced as the type that was sold, also after the guest moved to a room of another type.
  const typeOf = (u: Row<UnitDoc>): string => String(oldLines.get(String(u._id))?.unitTypeId ?? u.unitTypeId);
  const typeIds = [...new Set(units.map(typeOf))].map(oid);
  const planIds = stay.units.map((u) => u.ratePlanId).filter((p): p is string => Boolean(p)).map(oid);
  const [types, plans, manual, loadedTaxes] = await Promise.all([
    UnitType.find({ propertyId: scope.propertyId, _id: { $in: typeIds } }).lean<Row<UnitTypeDoc>[]>(),
    planIds.length ? withDeleted(RatePlan.find({ propertyId: scope.propertyId, _id: { $in: planIds } })).lean<(Row<RatePlanDoc> & { deletedAt?: Date | null })[]>() : Promise.resolve([] as (Row<RatePlanDoc> & { deletedAt?: Date | null })[]),
    manualRatesFor(scope, typeIds, earliest, latest),
    existing?.taxRules ? Promise.resolve(existing.taxRules) : loadTaxRules(scope),
  ]);
  const taxes = loadedTaxes;
  const typeMap = new Map(types.map((t) => [String(t._id), t]));
  const planMap = new Map(plans.map((p) => [String(p._id), p]));

  const lines: ResolvedLine[] = [];
  const fixedByLine: (Record<string, { rate: number; source: 'custom' | never; extraGuests?: number }> | undefined)[] = [];
  let reused = 0;
  stay.units.forEach((line, i) => {
    const unit = unitMap.get(line.unitId);
    const type = unit ? typeMap.get(typeOf(unit)) : undefined;
    const old = oldLines.get(line.unitId);
    // A unit that was retired after it was booked still works for that booking; it cannot be added to another.
    if (!unit || !type || (unit.active === false && !old)) {
      fields[`units.${i}.unitId`] = 'This unit is not available to book';
      return;
    }
    let plan: PlanSnapshot | null = null;
    let planId: Types.ObjectId | null = null;
    if (line.ratePlanId) {
      const doc = planMap.get(line.ratePlanId);
      const sameAsBooked = Boolean(old && old.ratePlanId && String(old.ratePlanId) === line.ratePlanId);
      const live = doc && !doc.deletedAt && doc.active !== false ? doc : null;
      if (doc && String(doc.unitTypeId) !== String(type._id)) {
        fields[`units.${i}.ratePlanId`] = 'This rate plan does not apply to the unit';
        return;
      }
      if (live) plan = snapshotOf(live);
      else if (sameAsBooked && old?.planSnapshot) plan = old.planSnapshot;
      else if (sameAsBooked && doc) plan = snapshotOf(doc);
      if (!plan) {
        fields[`units.${i}.ratePlanId`] = 'This rate plan does not apply to the unit';
        return;
      }
      planId = oid(line.ratePlanId);
      const nights = daysBetween(dated[i]!.arrival, dated[i]!.departure);
      if (nights < plan.minStay) fields[`units.${i}.ratePlanId`] = `${plan.name} needs at least ${plan.minStay} nights`;
      else if (plan.maxStay != null && nights > plan.maxStay) fields[`units.${i}.ratePlanId`] = `${plan.name} allows at most ${plan.maxStay} nights`;
    }
    const maxAdults = unit.maxAdults ?? 2;
    const maxChildren = unit.maxChildren ?? 0;
    if (line.adults > maxAdults) fields[`units.${i}.adults`] = `${unit.name} takes at most ${maxAdults} adults`;
    if (line.children > maxChildren) fields[`units.${i}.children`] = `${unit.name} takes at most ${maxChildren} children`;
    lines.push({ unit, type, plan, planId, arrival: dated[i]!.arrival, departure: dated[i]!.departure, adults: line.adults, children: line.children, customRate: line.customRate ?? null });

    // Nights the booking already has keep the price it was made with.
    const samePlan = old ? String(old.ratePlanId ?? '') === String(line.ratePlanId ?? '') : false;
    const sameRate = old ? (old.customRate ?? null) === (line.customRate ?? null) : false;
    const priced = old && samePlan && sameRate ? oldPricing.get(line.unitId) : undefined;
    if (priced && old) {
      const sameGuests = old.adults === line.adults && old.children === line.children;
      const fixed: Record<string, { rate: number; source: never; extraGuests?: number }> = {};
      for (const n of priced.nights) {
        fixed[n.date] = { rate: n.rate, source: n.source as never, ...(sameGuests ? { extraGuests: n.extraGuests } : {}) };
      }
      fixedByLine[lines.length - 1] = fixed as never;
    }
  });
  if (Object.keys(fields).length > 0) throw invalid(fields);

  let price: PriceBreakdown;
  try {
    price = priceBooking({
      arrival: stay.arrival,
      departure: stay.departure,
      units: lines.map((l, i) => ({
        key: String(l.unit._id),
        arrival: l.arrival,
        departure: l.departure,
        adults: l.adults,
        children: l.children,
        occupancy: l.type.defaultOccupancy,
        plan: l.plan ? l.plan.pricing : typeFallbackPlan(l.type),
        manualRates: manual.get(String(l.type._id)) ?? {},
        customRate: l.customRate,
        ...(fixedByLine[i] ? { fixedNights: fixedByLine[i] as never } : {}),
      })),
      extras: stay.extras ?? [],
      discount: stay.discount ? { type: stay.discount.type, value: stay.discount.value } : null,
      taxes,
    });
  } catch (e) {
    if (e instanceof RangeError) throw invalid({ departure: e.message });
    throw e;
  }
  for (const [i, l] of lines.entries()) {
    const fixed = fixedByLine[i] as Record<string, unknown> | undefined;
    if (fixed && l.customRate == null) reused += price.units[i]!.nights.filter((n) => n.date in fixed).length;
  }
  const totalNights = price.units.reduce((sum, u) => sum + u.nights.length, 0);
  return { price, terms: strictestTerms(lines.map((l) => l.plan?.cancellation ?? DEFAULT_TERMS)), lines, taxRules: [...taxes], changedNights: totalNights - reused };
}

// ---------------------------------------------------------------------------
// Availability and locking
// ---------------------------------------------------------------------------

/** What the night helpers need of a stay: units with their dates. */
export interface NightsInput {
  arrival: string;
  departure: string;
  units: { unitId: string; arrival?: string | undefined; departure?: string | undefined }[];
}

export interface Busy {
  kind: 'booked' | 'blocked';
  reason: string;
}

/** Units that cannot be sold for the nights `arrival` to `departure` (exclusive): booked or out of order. */
export async function findBusy(scope: Scope, arrival: string, departure: string, options: { unitIds?: Types.ObjectId[]; excludeBookingId?: Types.ObjectId } = {}): Promise<Map<string, Busy>> {
  const lastNight = addDays(departure, -1);
  const unitFilter = options.unitIds ? { unitId: { $in: options.unitIds } } : {};
  const [nights, blocks] = await Promise.all([
    UnitNight.find({
      propertyId: scope.propertyId,
      date: { $gte: arrival, $lte: lastNight },
      ...unitFilter,
      ...(options.excludeBookingId ? { bookingId: { $ne: options.excludeBookingId } } : {}),
    })
      .select('unitId')
      .lean<{ unitId: Types.ObjectId }[]>(),
    UnitBlock.find({ propertyId: scope.propertyId, from: { $lte: lastNight }, to: { $gte: arrival }, ...unitFilter }).lean<{ unitId: Types.ObjectId; reason: string }[]>(),
  ]);
  const busy = new Map<string, Busy>();
  for (const n of nights) busy.set(String(n.unitId), { kind: 'booked', reason: '' });
  for (const b of blocks) busy.set(String(b.unitId), { kind: 'blocked', reason: b.reason });
  return busy;
}

async function unitNames(ids: string[]): Promise<Map<string, string>> {
  const rows = await withDeleted(Unit.find({ _id: { $in: ids.map(oid) } })).select('name').lean<{ _id: Types.ObjectId; name: string }[]>();
  return new Map(rows.map((r) => [String(r._id), r.name]));
}

/** Like `findBusy`, for units that each stay their own nights. Keyed by unit. */
export async function findBusyLines(scope: Scope, stay: NightsInput, excludeBookingId?: Types.ObjectId): Promise<Map<string, Busy>> {
  const lines = datedLines(stay);
  const found = await Promise.all(lines.map((l) => findBusy(scope, l.arrival, l.departure, { unitIds: [oid(l.unitId)], ...(excludeBookingId ? { excludeBookingId } : {}) })));
  const busy = new Map<string, Busy>();
  for (const m of found) for (const [k, v] of m) busy.set(k, v);
  return busy;
}

/** 409 naming the units that are taken, mapped to the form fields. */
export async function assertFree(scope: Scope, stay: NightsInput, excludeBookingId?: Types.ObjectId): Promise<void> {
  const busy = await findBusyLines(scope, stay, excludeBookingId);
  if (busy.size === 0) return;
  throw await unavailableError(stay.units.map((u) => u.unitId), busy);
}

async function unavailableError(unitIds: string[], busy: Map<string, Busy>): Promise<AppError> {
  const names = await unitNames([...busy.keys()]);
  const fields: Record<string, string> = {};
  unitIds.forEach((id, i) => {
    const b = busy.get(id);
    if (b) fields[`units.${i}.unitId`] = b.kind === 'blocked' ? `${names.get(id) ?? 'This unit'} is out of order for these dates` : `${names.get(id) ?? 'This unit'} is already booked for these dates`;
  });
  const list = [...busy.keys()].map((id) => names.get(id) ?? id).join(', ');
  return new AppError('conflict', `Not available for these dates: ${list}`, fields);
}

export const isDuplicateKey = (e: unknown): boolean => {
  const err = e as { code?: number; writeErrors?: { code?: number }[]; errorResponse?: { code?: number } };
  return err?.code === 11000 || err?.errorResponse?.code === 11000 || Boolean(err?.writeErrors?.some((w) => w.code === 11000));
};

/**
 * Claims the given unit nights for a booking. Each night is a row under a unique index, so a second request for the same
 * unit and night fails no matter how the two interleave; a failed attempt removes exactly its own rows and reports 409.
 */
export async function lockNights(scope: Scope, bookingId: Types.ObjectId, pairs: { unitId: string; date: string }[]): Promise<Types.ObjectId> {
  const lockId = new Types.ObjectId();
  if (pairs.length === 0) return lockId;
  try {
    await UnitNight.insertMany(
      pairs.map((p) => ({ orgId: scope.orgId, propertyId: scope.propertyId, unitId: oid(p.unitId), date: p.date, bookingId, lockId })),
      { ordered: true },
    );
  } catch (e) {
    await UnitNight.deleteMany({ lockId });
    if (isDuplicateKey(e)) throw new AppError('conflict', 'One of the units was just booked by someone else. Pick another unit or other dates.');
    throw e;
  }
  return lockId;
}

export const releaseLock = (lockId: Types.ObjectId): Promise<unknown> => UnitNight.deleteMany({ lockId });
export const releaseBooking = (bookingId: Types.ObjectId): Promise<unknown> => UnitNight.deleteMany({ bookingId });

export const nightPairs = (units: { unitId: string; arrival?: string | undefined; departure?: string | undefined }[], arrival: string, departure: string): { unitId: string; date: string }[] =>
  units.flatMap((u) => eachDay(u.arrival ?? arrival, addDays(u.departure ?? departure, -1)).map((date) => ({ unitId: u.unitId, date })));

/** Blocks may be added while a booking is being made: look again after the nights are locked. */
export async function assertNotBlocked(scope: Scope, stay: NightsInput): Promise<void> {
  const busy = await findBusyLines(scope, stay);
  const blocked = new Map([...busy].filter(([, b]) => b.kind === 'blocked'));
  if (blocked.size > 0) throw await unavailableError(stay.units.map((u) => u.unitId), blocked);
}

/** Changes the nights a booking holds to exactly `target`: claims the new ones first, then gives back the rest. */
export async function moveNights(scope: Scope, bookingId: Types.ObjectId, stay: NightsInput): Promise<{ finish: () => Promise<void>; undo: () => Promise<unknown> }> {
  const target = nightPairs(stay.units, stay.arrival, stay.departure);
  const held = await UnitNight.find({ bookingId }).select('unitId date').lean<{ _id: Types.ObjectId; unitId: Types.ObjectId; date: string }[]>();
  const key = (unitId: string, date: string): string => `${unitId}|${date}`;
  const heldKeys = new Set(held.map((h) => key(String(h.unitId), h.date)));
  const targetKeys = new Set(target.map((t) => key(t.unitId, t.date)));
  const fresh = target.filter((t) => !heldKeys.has(key(t.unitId, t.date)));
  const lockId = await lockNights(scope, bookingId, fresh);
  try {
    await assertNotBlocked(scope, stay);
  } catch (e) {
    await releaseLock(lockId);
    throw e;
  }
  const obsolete = held.filter((h) => !targetKeys.has(key(String(h.unitId), h.date))).map((h) => h._id);
  return {
    finish: async () => {
      if (obsolete.length) await UnitNight.deleteMany({ _id: { $in: obsolete } });
    },
    undo: () => releaseLock(lockId),
  };
}

// ---------------------------------------------------------------------------
// Availability search
// ---------------------------------------------------------------------------

export async function searchAvailability(
  scope: Scope,
  query: { arrival: string; departure: string; adults: number; children: number; excludeBookingId?: Types.ObjectId },
): Promise<AvailabilityResult> {
  const nights = daysBetween(query.arrival, query.departure);
  if (nights < 1) throw invalid({ departure: 'The departure must be after the arrival' });
  if (nights > 365) throw invalid({ departure: 'A stay cannot be longer than 365 nights' });
  const [types, allUnits, plans, busy] = await Promise.all([
    UnitType.find({ propertyId: scope.propertyId }).sort({ name: 1 }).lean<Row<UnitTypeDoc>[]>(),
    Unit.find({ propertyId: scope.propertyId, active: { $ne: false } }).sort({ name: 1 }).lean<Row<UnitDoc>[]>(),
    RatePlan.find({ propertyId: scope.propertyId, active: true }).sort({ createdAt: 1 }).lean<Row<RatePlanDoc>[]>(),
    findBusy(scope, query.arrival, query.departure, query.excludeBookingId ? { excludeBookingId: query.excludeBookingId } : {}),
  ]);
  const manual = await manualRatesFor(scope, types.map((t) => t._id), query.arrival, query.departure);

  const result: AvailabilityType[] = types.filter((type) => allUnits.some((u) => String(u.unitTypeId) === String(type._id))).map((type) => {
    const units = allUnits.filter((u) => String(u.unitTypeId) === String(type._id));
    const free = units.filter((u) => !busy.has(String(u._id)) && (u.maxAdults ?? 2) >= query.adults && (u.maxChildren ?? 0) >= query.children);
    const typePlans = plans.filter((p) => String(p.unitTypeId) === String(type._id));
    const options: (Row<RatePlanDoc> | null)[] = typePlans.length ? typePlans : [null];
    return {
      unitTypeId: String(type._id),
      name: type.name,
      category: type.category,
      occupancy: type.defaultOccupancy,
      totalUnits: units.length,
      freeUnits: free.map((u) => ({ id: String(u._id), name: u.name, maxAdults: u.maxAdults ?? 2, maxChildren: u.maxChildren ?? 0, floor: u.floor ?? '', status: u.status ?? 'vacant_clean' })),
      plans: options.map((plan) => {
        const priced = priceUnit(
          { key: 'q', adults: query.adults, children: query.children, occupancy: type.defaultOccupancy, plan: plan ? planPricing(plan) : typeFallbackPlan(type), manualRates: manual.get(String(type._id)) ?? {} },
          query.arrival,
          query.departure,
        );
        const minStay = plan?.minStay ?? 1;
        const maxStay = plan?.maxStay ?? null;
        return {
          ratePlanId: plan ? String(plan._id) : null,
          name: plan?.name ?? 'Base rate',
          mealPlan: plan?.mealPlan ?? 'room_only',
          nightly: priced.nights.map((n) => ({ date: n.date, rate: n.rate, source: n.source })),
          roomTotal: priced.roomTotal,
          extraGuestTotal: priced.extraGuestTotal,
          total: priced.total,
          stayOk: nights >= minStay && (maxStay == null || nights <= maxStay),
          minStay,
          maxStay,
          cancellation: planTerms(plan),
        };
      }),
    };
  });
  return { arrival: query.arrival, departure: query.departure, nights, types: result };
}

// ---------------------------------------------------------------------------
// Confirmation numbers and creating a booking
// ---------------------------------------------------------------------------

export async function nextSequence(scope: Scope, key: string): Promise<number> {
  const filter = { orgId: scope.orgId, propertyId: scope.propertyId, key };
  for (let attempt = 0; ; attempt += 1) {
    try {
      const row = await runAsSystem(() => Counter.findOneAndUpdate(filter, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' }).lean<{ seq: number }>());
      return row!.seq;
    } catch (e) {
      // Two first requests of the year can race to create the counter: the loser retries and increments.
      if (attempt < 3 && isDuplicateKey(e)) continue;
      throw e;
    }
  }
}

export interface PropertyInfo {
  code: string;
  timezone: string;
  weekendDays: number[];
  options: PropertyOptions;
  /** The open business day. Its date is "today" for everything the front desk does. */
  day: BusinessDay;
}

export async function loadProperty(propertyId: Types.ObjectId): Promise<PropertyInfo> {
  const p = await Property.findOne({ _id: propertyId }).select('code timezone weekendDays options').lean<{ code?: string; timezone?: string; weekendDays?: number[]; options?: Partial<PropertyOptions> }>();
  if (!p) throw notFound('Property');
  const timezone = p.timezone || DEFAULT_TIMEZONE;
  return { code: p.code || 'BKG', timezone, weekendDays: p.weekendDays ?? [5, 6], options: optionsOf(p.options), day: await businessDay(propertyId, timezone) };
}

/** Refuses a payment method, source or meal plan the property switched off in its settings. */
export function assertOffered<K extends keyof PropertyOptions>(property: PropertyInfo, key: K, value: PropertyOptions[K][number], field: string): void {
  if (!(property.options[key] as readonly string[]).includes(value)) throw invalid({ [field]: 'This is switched off in the settings of the property' });
}

export const todayInZone = (timeZone: string, now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** Lines to store. Units the booking already has (`previous`) keep their id and what the front desk recorded. */
export const toLineDocs = (resolved: ResolvedStay, keep: Map<string, PlanSnapshot | null> = new Map(), previous: BookingLineDoc[] = []): (Omit<BookingLineDoc, '_id'> & { _id?: Types.ObjectId })[] =>
  resolved.lines.map((l) => ({
    ...pickStay(previous.find((p) => String(p.unitId) === String(l.unit._id))),
    unitId: l.unit._id,
    unitTypeId: l.type._id,
    ratePlanId: l.planId,
    adults: l.adults,
    children: l.children,
    customRate: l.customRate,
    arrival: l.arrival,
    departure: l.departure,
    planSnapshot: keep.get(String(l.unit._id)) ?? l.plan,
  }));

const pickStay = (line?: BookingLineDoc): Partial<Pick<BookingLineDoc, '_id' | 'stay'>> => (line ? { _id: line._id, stay: line.stay ?? null } : {});

export interface CreateOptions {
  /** Used by the seed script and duplicate: skip the blacklist check or force a status. */
  status?: BookingStatus;
  /** Chosen beforehand, so that a repeated website request can find what the first one made. */
  bookingId?: Types.ObjectId;
}

/** The whole create flow: price, check, lock the nights, number, save. Used by the API and the seed. */
export async function createBooking(scope: Scope, property: PropertyInfo, input: CreateBookingInput & { source?: string }, options: CreateOptions = {}): Promise<BookingRow> {
  const guest = await Guest.findOne({ _id: oid(input.guestId) }).select('blacklisted blacklistReason firstName lastName').lean<{ blacklisted: boolean; blacklistReason: string }>();
  if (!guest) throw invalid({ guestId: 'Guest not found' });
  if (guest.blacklisted && !input.acknowledgeBlacklist) {
    throw new AppError('conflict', `This guest is blacklisted: ${guest.blacklistReason || 'no reason given'}. Confirm to book anyway.`, { guestId: 'blacklisted' });
  }

  const stay = input as unknown as StayInput;
  const resolved = await resolveStay(scope, stay);
  await assertFree(scope, stay);

  const bookingId = options.bookingId ?? new Types.ObjectId();
  const lockId = await lockNights(scope, bookingId, nightPairs(stay.units, stay.arrival, stay.departure));
  try {
    await assertNotBlocked(scope, stay);
    const year = Number(todayInZone(property.timezone).slice(0, 4));
    const sequence = await nextSequence(scope, `booking:${year}`);
    const deposit = input.deposit ?? { amount: 0, received: null };
    const received = deposit.received ?? null;
    const paid = received ? Math.min(deposit.amount, Number.MAX_SAFE_INTEGER) : 0;
    const doc = await Booking.create({
      _id: bookingId,
      orgId: scope.orgId,
      propertyId: scope.propertyId,
      confirmationNo: confirmationNumber(property.code, year, sequence),
      year,
      sequence,
      status: options.status ?? 'confirmed',
      source: input.source ?? 'direct',
      guestId: oid(input.guestId),
      arrival: resolved.price.arrival,
      departure: resolved.price.departure,
      nights: resolved.price.nights,
      units: toLineDocs(resolved),
      extras: stay.extras ?? [],
      discount: stay.discount ? { type: stay.discount.type, value: stay.discount.value, reason: stay.discount.reason ?? '' } : null,
      pricing: resolved.price,
      total: resolved.price.grandTotal,
      paid,
      balance: resolved.price.grandTotal - paid,
      depositAmount: deposit.amount,
      payments: received && deposit.amount > 0 ? [{ kind: 'deposit', amount: deposit.amount, method: received.method, reference: received.reference ?? '', at: new Date(), ...(await actor()) }] : [],
      notes: input.notes ?? '',
      specialRequests: input.specialRequests ?? '',
      groupName: input.groupName ?? '',
      adults: resolved.lines.reduce((s, l) => s + l.adults, 0),
      children: resolved.lines.reduce((s, l) => s + l.children, 0),
      terms: resolved.terms,
      taxRules: resolved.taxRules,
    });
    return doc.toObject() as unknown as BookingRow;
  } catch (e) {
    await releaseLock(lockId);
    throw e;
  }
}

/** Runs `fn` as the organization (no signed-in user): used by scripts that create bookings outside a request. */
export const asOrg = <T>(orgId: Types.ObjectId, fn: () => T, userId: Types.ObjectId | null = null): T =>
  runWithTenant({ orgId: String(orgId), userId: userId ? String(userId) : null, allowedPropertyIds: null }, fn);

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

const iso = (d: Date | string): string => new Date(d).toISOString();

export async function toBookingRecords(rows: BookingRow[]): Promise<BookingRecord[]> {
  const guestIds = [...new Set(rows.flatMap((r) => [String(r.guestId), ...r.units.flatMap((u) => (u.stay?.guestIds ?? []).map(String))]))].map(oid);
  const unitIds = [...new Set(rows.flatMap((r) => r.units.flatMap((u) => [String(u.unitId), ...(u.stay?.moves ?? []).flatMap((m) => [String(m.fromUnitId), String(m.toUnitId)])])))].map(oid);
  const typeIds = [...new Set(rows.flatMap((r) => r.units.map((u) => String(u.unitTypeId))))].map(oid);
  const planIds = [...new Set(rows.flatMap((r) => r.units.map((u) => (u.ratePlanId ? String(u.ratePlanId) : ''))).filter(Boolean))].map(oid);
  const invoiceIds = rows.flatMap((r) => (r.invoiceId ? [r.invoiceId] : []));
  const [guests, units, types, plans, invoices] = await Promise.all([
    withDeleted(Guest.find({ _id: { $in: guestIds } })).lean<Row<{ firstName: string; lastName: string; phone: string; email: string; nationality: string; vip: boolean; blacklisted: boolean }>[]>(),
    withDeleted(Unit.find({ _id: { $in: unitIds } })).select('name').lean<{ _id: Types.ObjectId; name: string }[]>(),
    withDeleted(UnitType.find({ _id: { $in: typeIds } })).select('name').lean<{ _id: Types.ObjectId; name: string }[]>(),
    planIds.length ? withDeleted(RatePlan.find({ _id: { $in: planIds } })).select('name').lean<{ _id: Types.ObjectId; name: string }[]>() : Promise.resolve([]),
    invoiceIds.length ? Invoice.find({ _id: { $in: invoiceIds } }).select('number').lean<{ _id: Types.ObjectId; number: string }[]>() : Promise.resolve([]),
  ]);
  const invoiceMap = new Map(invoices.map((i) => [String(i._id), i.number]));
  const guestMap = new Map(guests.map((g) => [String(g._id), g]));
  const unitMap = new Map(units.map((u) => [String(u._id), u.name]));
  const typeMap = new Map(types.map((t) => [String(t._id), t.name]));
  const planMap = new Map(plans.map((p) => [String(p._id), p.name]));
  return rows.map((r) => {
    const g = guestMap.get(String(r.guestId));
    return {
      id: String(r._id),
      propertyId: String(r.propertyId),
      confirmationNo: r.confirmationNo,
      status: r.status,
      source: r.source,
      guest: {
        id: String(r.guestId),
        name: g ? `${g.firstName} ${g.lastName}`.trim() : 'Deleted guest',
        phone: g?.phone ?? '',
        email: g?.email ?? '',
        nationality: g?.nationality ?? '',
        vip: g?.vip ?? false,
        blacklisted: g?.blacklisted ?? false,
      },
      arrival: r.arrival,
      departure: r.departure,
      nights: r.nights,
      units: r.units.map((u) => ({
        lineId: String(u._id),
        arrival: u.arrival ?? r.arrival,
        departure: u.departure ?? r.departure,
        planSnapshot: u.planSnapshot ?? null,
        unitId: String(u.unitId),
        unitName: unitMap.get(String(u.unitId)) ?? 'Removed unit',
        unitTypeId: String(u.unitTypeId),
        unitTypeName: typeMap.get(String(u.unitTypeId)) ?? '',
        ratePlanId: u.ratePlanId ? String(u.ratePlanId) : null,
        ratePlanName: u.ratePlanId ? planMap.get(String(u.ratePlanId)) ?? 'Removed plan' : 'Base rate',
        adults: u.adults,
        children: u.children,
        customRate: u.customRate ?? null,
        stayState: stayStateOf(r, u),
        stay: u.stay
          ? {
              checkedInAt: u.stay.checkedInAt ? iso(u.stay.checkedInAt) : null,
              checkedInBy: u.stay.checkedInBy,
              checkedOutAt: u.stay.checkedOutAt ? iso(u.stay.checkedOutAt) : null,
              checkedOutBy: u.stay.checkedOutBy,
              checkedInOn: u.stay.checkedInOn ?? (u.stay.checkedInAt ? todayInZone(DEFAULT_TIMEZONE, new Date(u.stay.checkedInAt)) : null),
              leftOn: u.stay.leftOn,
              keyNumber: u.stay.keyNumber,
              guests: u.stay.guestIds.map((id) => {
                const other = guestMap.get(String(id));
                return { id: String(id), name: other ? `${other.firstName} ${other.lastName}`.trim() : 'Deleted guest', nationality: other?.nationality ?? '' };
              }),
              moves: u.stay.moves.map((m) => ({ fromUnitName: unitMap.get(String(m.fromUnitId)) ?? 'Removed unit', toUnitName: unitMap.get(String(m.toUnitId)) ?? 'Removed unit', date: m.date, at: iso(m.at), by: m.by, reason: m.reason })),
            }
          : null,
      })),
      extras: r.extras.map((e) => ({ name: e.name, quantity: e.quantity, unitPrice: e.unitPrice, mode: e.mode })),
      discount: r.discount ? { type: r.discount.type, value: r.discount.value, reason: r.discount.reason ?? '' } : null,
      pricing: r.pricing,
      total: r.total,
      paid: r.paid,
      balance: r.balance,
      deposit: { amount: r.depositAmount },
      payments: r.payments.map((p) => ({ id: String(p._id), kind: p.kind, amount: p.amount, method: p.method, reference: p.reference ?? '', at: iso(p.at) })),
      notes: r.notes ?? '',
      specialRequests: r.specialRequests ?? '',
      groupName: r.groupName ?? '',
      writeOff: r.writeOff ? { amount: r.writeOff.amount, reason: r.writeOff.reason, at: iso(r.writeOff.at), by: r.writeOff.by } : null,
      credited: r.credited ?? 0,
      invoice: r.invoiceId && invoiceMap.has(String(r.invoiceId)) ? { id: String(r.invoiceId), number: invoiceMap.get(String(r.invoiceId))! } : null,
      openBalance: r.openBalance ? { amount: r.openBalance.amount, reason: r.openBalance.reason, at: iso(r.openBalance.at), by: r.openBalance.by } : null,
      taxRules: r.taxRules ?? [],
      cancellation: r.cancellation
        ? {
            at: iso(r.cancellation.at),
            reason: r.cancellation.reason,
            kind: r.cancellation.kind,
            penalty: r.cancellation.penalty,
            waived: r.cancellation.waived,
            refundDue: r.cancellation.refundDue,
            settlement: r.cancellation.settlement,
          }
        : null,
      terms: { policy: r.terms.policy, freeUntilDays: r.terms.freeUntilDays, penaltyNights: r.terms.penaltyNights },
      createdAt: iso(r.createdAt),
      updatedAt: iso(r.updatedAt),
    };
  });
}

export async function toListItems(rows: BookingRow[]): Promise<BookingListItem[]> {
  const guestIds = [...new Set(rows.map((r) => String(r.guestId)))].map(oid);
  const unitIds = [...new Set(rows.flatMap((r) => r.units.map((u) => String(u.unitId))))].map(oid);
  const typeIds = [...new Set(rows.flatMap((r) => r.units.map((u) => String(u.unitTypeId))))].map(oid);
  const [guests, units, types] = await Promise.all([
    withDeleted(Guest.find({ _id: { $in: guestIds } })).select('firstName lastName phone').lean<{ _id: Types.ObjectId; firstName: string; lastName: string; phone: string }[]>(),
    withDeleted(Unit.find({ _id: { $in: unitIds } })).select('name').lean<{ _id: Types.ObjectId; name: string }[]>(),
    withDeleted(UnitType.find({ _id: { $in: typeIds } })).select('name').lean<{ _id: Types.ObjectId; name: string }[]>(),
  ]);
  const guestMap = new Map(guests.map((g) => [String(g._id), g]));
  const unitMap = new Map(units.map((u) => [String(u._id), u.name]));
  const typeMap = new Map(types.map((t) => [String(t._id), t.name]));
  return rows.map((r) => {
    const g = guestMap.get(String(r.guestId));
    return {
      id: String(r._id),
      confirmationNo: r.confirmationNo,
      status: r.status,
      source: r.source,
      guestId: String(r.guestId),
      guestName: g ? `${g.firstName} ${g.lastName}`.trim() : 'Deleted guest',
      guestPhone: g?.phone ?? '',
      arrival: r.arrival,
      departure: r.departure,
      nights: r.nights,
      unitNames: r.units.map((u) => unitMap.get(String(u.unitId)) ?? 'Removed unit'),
      unitTypeNames: [...new Set(r.units.map((u) => typeMap.get(String(u.unitTypeId)) ?? ''))],
      adults: r.adults,
      children: r.children,
      total: r.total,
      paid: r.paid,
      balance: r.balance,
      groupName: r.groupName ?? '',
      createdAt: iso(r.createdAt),
    };
  });
}

// ---------------------------------------------------------------------------
// Stays: who is in which room
// ---------------------------------------------------------------------------

/** Bookings marked in house or left before the front desk existed have no stay on any line: the booking's status speaks for them. */
export function stayStateOf(booking: Pick<BookingRow, 'status' | 'units'>, line: Pick<BookingLineDoc, 'stay'>): StayState {
  if (line.stay) return line.stay.checkedOutAt ? 'checked_out' : 'in_house';
  if (booking.units.some((l) => l.stay)) return 'expected';
  return booking.status === 'checked_in' ? 'in_house' : booking.status === 'checked_out' ? 'checked_out' : 'expected';
}

export interface HeldNights {
  unitId: string;
  arrival: string;
  /** Exclusive. */
  departure: string;
}

/** The nights a line holds, room by room: earlier rooms up to each move, then the current one until the guest leaves. The last entry is the current room; empty stretches are left out. */
export function heldNights(line: HeldNights, stay?: StayDoc | null): HeldNights[] {
  const out: HeldNights[] = [];
  let from = line.arrival;
  for (const m of stay?.moves ?? []) {
    if (m.date > from) out.push({ unitId: String(m.fromUnitId), arrival: from, departure: m.date });
    if (m.date > from) from = m.date;
  }
  const end = stay?.leftOn && stay.leftOn < line.departure ? stay.leftOn : line.departure;
  if (end > from) out.push({ unitId: line.unitId, arrival: from, departure: end });
  return out;
}

/** `stay` as the nights to hold, using what the front desk recorded on the booking's own lines. */
export const heldStay = (stay: StayInput, booking: Pick<BookingRow, 'units'>): NightsInput => ({
  arrival: stay.arrival,
  departure: stay.departure,
  units: datedLines(stay).flatMap((l) => heldNights({ unitId: l.unitId, arrival: l.arrival, departure: l.departure }, booking.units.find((b) => String(b.unitId) === l.unitId)?.stay)),
});

/** Lines of an existing booking in the shape the pricing flow takes. */
export const stayOf = (b: Pick<BookingRow, 'arrival' | 'departure' | 'units' | 'extras' | 'discount'>): StayInput => ({
  arrival: b.arrival,
  departure: b.departure,
  units: b.units.map((u) => ({ unitId: String(u.unitId), arrival: u.arrival ?? b.arrival, departure: u.departure ?? b.departure, ratePlanId: u.ratePlanId ? String(u.ratePlanId) : null, adults: u.adults, children: u.children, customRate: u.customRate ?? null })),
  extras: b.extras.map((e) => ({ name: e.name, quantity: e.quantity, unitPrice: e.unitPrice, mode: e.mode })),
  discount: b.discount ? { type: b.discount.type, value: b.discount.value, reason: b.discount.reason } : null,
});

// ---------------------------------------------------------------------------
// Protecting units
// ---------------------------------------------------------------------------

/**
 * Stops a unit from being deleted or taken out of service while confirmed or in-house bookings still use it from
 * today on. The error lists those bookings so staff can move them first.
 */
export async function assertNoUpcomingBookings(propertyId: Types.ObjectId, unitIds: Types.ObjectId[]): Promise<void> {
  const property = await loadProperty(propertyId);
  const today = property.day.date;
  const rows = await Booking.find({ propertyId, status: { $in: ['confirmed', 'checked_in'] }, departure: { $gt: today }, 'units.unitId': { $in: unitIds } })
    .sort({ arrival: 1 })
    .limit(200)
    .lean<BookingRow[]>();
  const wanted = new Set(unitIds.map(String));
  const affected: { row: BookingRow; unitId: string }[] = [];
  for (const row of rows) {
    for (const l of row.units) {
      if (wanted.has(String(l.unitId)) && (l.departure ?? row.departure) > today) affected.push({ row, unitId: String(l.unitId) });
    }
  }
  if (affected.length === 0) return;
  const [guests, names] = await Promise.all([
    withDeleted(Guest.find({ _id: { $in: [...new Set(affected.map((a) => String(a.row.guestId)))].map(oid) } })).select('firstName lastName').lean<{ _id: Types.ObjectId; firstName: string; lastName: string }[]>(),
    unitNames([...new Set(affected.map((a) => a.unitId))]),
  ]);
  const guestMap = new Map(guests.map((g) => [String(g._id), `${g.firstName} ${g.lastName}`.trim()]));
  const bookings: AffectedBooking[] = affected.map(({ row, unitId }) => {
    const line = row.units.find((l) => String(l.unitId) === unitId);
    return {
      id: String(row._id),
      confirmationNo: row.confirmationNo,
      guestName: guestMap.get(String(row.guestId)) ?? '',
      status: row.status,
      arrival: line?.arrival ?? row.arrival,
      departure: line?.departure ?? row.departure,
      unitName: names.get(unitId) ?? '',
    };
  });
  const count = bookings.length;
  throw new AppError(
    'conflict',
    `${count === 1 ? '1 booking still uses' : `${count} bookings still use`} ${unitIds.length === 1 ? 'this unit' : 'these units'} from today on. Move them to another unit first.`,
    undefined,
    undefined,
    { bookings },
  );
}
