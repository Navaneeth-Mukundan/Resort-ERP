import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { DEFAULT_TIMEZONE, NO_STAY_FEE, POLICY_TOPICS, SETUP_STEPS, kpisOf, optionsOf, revenueOf } from '@resort/shared';
import type { OverviewResult, PropertyPolicies, PropertyRecord, PropertyStats } from '@resort/shared';
import { requireOrgContext } from '../../tenancy/context';
import { withDeleted } from '../../tenancy/plugin';
import { Booking } from '../bookings/models';
import { dailyMetrics, outstandingTotal, sumDays, todayCounts } from '../bookings/metrics';
import type { PeriodMetrics } from '../bookings/metrics';
import { todayInZone } from '../bookings/service';
import { costPerDay } from '../expenses/service';
import { FileDoc } from '../files/model';
import { signFileUrl } from '../files/signing';
import { Property } from '../identity/models';
import type { PropertyDoc } from '../identity/models';
import { businessDay } from '../night-audit/business-day';
import { Unit, UnitType } from './models';

type Row<T> = T & { _id: Types.ObjectId };

export const slugify = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/[^a-z0-9-]/gi, '')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 36) || 'property';

/** A short code for confirmation numbers, e.g. "Saadiyat Beach Villas" → SBV. */
export function codeFrom(name: string): string {
  const letters = name
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  return (letters.length >= 2 ? letters : name.replace(/[^A-Za-z0-9]/g, '').toUpperCase()).slice(0, 3).padEnd(2, 'X');
}

/** Picks a slug and code no other property of the organization uses (including archived ones). */
export async function uniqueIdentity(name: string): Promise<{ slug: string; code: string }> {
  const taken = await withDeleted(Property.find({}).select('slug code').lean());
  const slugs = new Set(taken.map((r) => r.slug));
  const codes = new Set(taken.map((r) => r.code));
  const base = slugify(name);
  let slug = base;
  for (let i = 2; slugs.has(slug); i++) slug = `${base}-${i}`;
  const prefix = codeFrom(name);
  let code = prefix;
  for (let i = 2; codes.has(code); i++) code = `${prefix.slice(0, 4)}${i}`.slice(0, 5);
  return { slug, code };
}

export async function toPropertyRecord(
  app: FastifyInstance,
  doc: Row<PropertyDoc>,
  counts?: { unitTypes: number; units: number },
): Promise<PropertyRecord> {
  const ids = (doc.photoIds ?? []).map(String);
  // Photos that were deleted from the file store simply drop out.
  const files = ids.length
    ? await FileDoc.find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } }).select('_id').lean()
    : [];
  const alive = new Set(files.map((f) => String(f._id)));
  const photos = ids
    .filter((id) => alive.has(id))
    .map((id, index) => ({ id, url: signFileUrl(app, id).url, isCover: index === 0 }));
  return {
    id: String(doc._id),
    slug: doc.slug,
    code: doc.code ?? '',
    name: doc.name,
    type: doc.type ?? 'resort',
    status: doc.status ?? 'active',
    setupStep: doc.setupStep ?? SETUP_STEPS[0],
    address: {
      line1: doc.address?.line1 ?? '',
      line2: doc.address?.line2 ?? '',
      city: doc.address?.city ?? '',
      emirate: doc.address?.emirate ?? 'abu_dhabi',
    },
    location: doc.location ?? '',
    geo: doc.geo ? { lat: doc.geo.lat, lng: doc.geo.lng } : null,
    contact: { phone: doc.contact?.phone ?? '', email: doc.contact?.email ?? '', website: doc.contact?.website ?? '' },
    checkInTime: doc.checkInTime ?? '14:00',
    checkOutTime: doc.checkOutTime ?? '11:00',
    weekendDays: doc.weekendDays ?? [5, 6],
    earlyCheckInFee: doc.earlyCheckInFee ?? NO_STAY_FEE,
    lateCheckOutFee: doc.lateCheckOutFee ?? NO_STAY_FEE,
    timezone: doc.timezone ?? 'Asia/Dubai',
    currency: doc.currency ?? 'AED',
    taxProfile: {
      vatRegistered: doc.taxProfile?.vatRegistered ?? false,
      trn: doc.taxProfile?.trn ?? '',
      notes: doc.taxProfile?.notes ?? '',
    },
    invoiceSettings: {
      legalName: doc.invoiceSettings?.legalName ?? '',
      prefix: doc.invoiceSettings?.prefix ?? '',
      footerNote: doc.invoiceSettings?.footerNote ?? '',
      paymentTermsDays: doc.invoiceSettings?.paymentTermsDays ?? 0,
      autoIssue: doc.invoiceSettings?.autoIssue ?? true,
      logoPosition: doc.invoiceSettings?.logoPosition ?? 'start',
      showStay: doc.invoiceSettings?.showStay ?? true,
      showPayments: doc.invoiceSettings?.showPayments ?? true,
      bankDetails: doc.invoiceSettings?.bankDetails ?? '',
    },
    policies: Object.fromEntries(POLICY_TOPICS.map((k) => [k, doc.policies?.[k] ?? ''])) as PropertyPolicies,
    options: optionsOf(doc.options),
    logoUrl: doc.logoFileId ? signFileUrl(app, String(doc.logoFileId)).url : null,
    photos,
    coverUrl: photos[0]?.url ?? null,
    unitTypeCount: counts?.unitTypes ?? 0,
    unitCount: counts?.units ?? 0,
  };
}

/** How many unit types and units each of the given properties has (tenant-scoped aggregation). */
export async function countsByProperty(propertyIds: Types.ObjectId[]): Promise<Map<string, { unitTypes: number; units: number }>> {
  const match = { propertyId: { $in: propertyIds } };
  const [types, units] = await Promise.all([
    UnitType.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: match }, { $group: { _id: '$propertyId', n: { $sum: 1 } } }]),
    Unit.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: match }, { $group: { _id: '$propertyId', n: { $sum: 1 } } }]),
  ]);
  const out = new Map<string, { unitTypes: number; units: number }>();
  for (const id of propertyIds) out.set(String(id), { unitTypes: 0, units: 0 });
  for (const t of types) out.get(String(t._id))!.unitTypes = t.n;
  for (const u of units) out.get(String(u._id))!.units = u.n;
  return out;
}

async function timezones(propertyIds: Types.ObjectId[]): Promise<Map<string, string>> {
  const rows = await Property.find({ _id: { $in: propertyIds } }).select('timezone').lean<{ _id: Types.ObjectId; timezone?: string }[]>();
  return new Map(rows.map((r) => [String(r._id), r.timezone || 'Asia/Dubai']));
}

/**
 * The business day's numbers per property, from the bookings. A property without bookings reports `hasBookings: false`, so the
 * web shows an empty state instead of presenting zeros as results. Revenue is the month so far, without taxes and less credit notes; money is `null` for callers without financial access.
 */
export async function propertyStats(propertyIds: Types.ObjectId[], canSeeMoney: boolean): Promise<PropertyStats[]> {
  requireOrgContext();
  const [counts, zones] = await Promise.all([countsByProperty(propertyIds), timezones(propertyIds)]);
  return Promise.all(
    propertyIds.map(async (id) => {
      const { date: today } = await businessDay(id, zones.get(String(id)) ?? DEFAULT_TIMEZONE);
      const [day, month, outstanding, any] = await Promise.all([
        todayCounts(id, today),
        dailyMetrics(id, `${today.slice(0, 8)}01`, today, today, canSeeMoney),
        canSeeMoney ? outstandingTotal(id) : null,
        Booking.exists({ propertyId: id }),
      ]);
      const now = month.at(-1)!;
      const revenue = sumDays(month);
      return {
        propertyId: String(id),
        units: counts.get(String(id))?.units ?? 0,
        occupiedUnits: now.soldNights,
        occupancyRate: kpisOf(now).occupancyRate,
        arrivalsToday: day.arrivals.total,
        departuresToday: day.departures.total,
        inHouse: day.inHouse.units,
        revenueMonth: canSeeMoney ? revenueOf(revenue) : null,
        outstanding,
        hasBookings: Boolean(any),
      };
    }),
  );
}

/**
 * Per-property and combined figures for a period (days, both included; by default this month up to each property's
 * business day): revenue, occupancy, ADR and RevPAR, and approved expenses without recoverable VAT.
 */
export async function propertyOverview(rows: { _id: Types.ObjectId; name: string; timezone?: string | undefined }[], period: { from?: string | undefined; to?: string | undefined }): Promise<OverviewResult> {
  requireOrgContext();
  const perRow = await Promise.all(
    rows.map(async (r) => {
      const { date: today } = await businessDay(r._id, r.timezone || DEFAULT_TIMEZONE);
      const to = period.to ?? (period.from && period.from > today ? period.from : today);
      const from = period.from ?? `${to.slice(0, 8)}01`;
      const [days, any, costs] = await Promise.all([dailyMetrics(r._id, from, to, today), Booking.exists({ propertyId: r._id }), costPerDay(r._id, from, to)]);
      return { r, from, to, m: sumDays(days), any: Boolean(any) || costs.length > 0, expenses: costs.reduce((s, c) => s + c.cost, 0) };
    }),
  );
  const figures = (m: PeriodMetrics, expenses: number) => {
    const revenue = revenueOf(m);
    return { revenue, expenses, profit: revenue - expenses, ...kpisOf(m) };
  };
  const calendar = todayInZone(DEFAULT_TIMEZONE);
  return {
    period: { from: perRow[0]?.from ?? period.from ?? `${calendar.slice(0, 8)}01`, to: perRow[0]?.to ?? period.to ?? calendar },
    hasData: perRow.some((x) => x.any),
    totals: figures(sumDays(perRow.map((x) => x.m)), perRow.reduce((s, x) => s + x.expenses, 0)),
    properties: perRow.map((x) => ({ propertyId: String(x.r._id), name: x.r.name, ...figures(x.m, x.expenses) })),
  };
}
