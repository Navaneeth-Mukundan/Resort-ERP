import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { NO_STAY_FEE, SETUP_STEPS, daysBetween } from '@resort/shared';
import type { OverviewResult, PropertyRecord, PropertyStats } from '@resort/shared';
import { requireOrgContext } from '../../tenancy/context';
import { withDeleted } from '../../tenancy/plugin';
import { Booking } from '../bookings/models';
import { periodMetrics, todayCounts } from '../bookings/metrics';
import { FileDoc } from '../files/model';
import { signFileUrl } from '../files/signing';
import { Property } from '../identity/models';
import type { PropertyDoc } from '../identity/models';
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

/** The calendar day of `instant` at the property (YYYY-MM-DD). */
const dayIn = (timeZone: string, instant: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);

async function timezones(propertyIds: Types.ObjectId[]): Promise<Map<string, string>> {
  const rows = await Property.find({ _id: { $in: propertyIds } }).select('timezone').lean<{ _id: Types.ObjectId; timezone?: string }[]>();
  return new Map(rows.map((r) => [String(r._id), r.timezone || 'Asia/Dubai']));
}

/**
 * Today's numbers per property, from the bookings. A property without bookings reports `hasBookings: false`, so the
 * web shows an empty state instead of presenting zeros as results. Revenue is the month so far (room nights and extras
 * before tax); money is `null` for callers without financial access.
 */
export async function propertyStats(propertyIds: Types.ObjectId[], canSeeMoney: boolean, now = new Date()): Promise<PropertyStats[]> {
  requireOrgContext();
  const [counts, zones] = await Promise.all([countsByProperty(propertyIds), timezones(propertyIds)]);
  return Promise.all(
    propertyIds.map(async (id) => {
      const today = dayIn(zones.get(String(id)) ?? 'Asia/Dubai', now);
      const units = counts.get(String(id))?.units ?? 0;
      const [day, month] = await Promise.all([todayCounts(id, today), canSeeMoney ? periodMetrics(id, `${today.slice(0, 8)}01`, today) : Promise.resolve(null)]);
      return {
        propertyId: String(id),
        units,
        occupiedUnits: day.occupiedUnits,
        occupancyRate: units > 0 ? Math.min(1, day.occupiedUnits / units) : 0,
        arrivalsToday: day.arrivalsToday,
        departuresToday: day.departuresToday,
        inHouse: day.inHouse,
        revenueMonth: month ? month.roomRevenue + month.extrasRevenue : null,
        outstanding: canSeeMoney ? day.outstanding : null,
        hasBookings: day.hasBookings,
      };
    }),
  );
}

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * Per-property and combined figures for a period (days, both included): revenue, occupancy, ADR (room revenue per night
 * sold) and RevPAR (room revenue per available night). Expenses arrive with the expense module, so they are zero.
 */
export async function propertyOverview(
  rows: { _id: Types.ObjectId; name: string; timezone?: string | undefined }[],
  period: { from: Date | string; to: Date | string },
): Promise<OverviewResult> {
  requireOrgContext();
  const counts = await countsByProperty(rows.map((r) => r._id));
  const perRow = await Promise.all(
    rows.map(async (r) => {
      const zone = r.timezone || 'Asia/Dubai';
      const from = isDay(period.from) ? period.from : dayIn(zone, new Date(period.from));
      const to = isDay(period.to) ? period.to : dayIn(zone, new Date(period.to));
      const days = Math.max(1, daysBetween(from, to) + 1);
      const m = await periodMetrics(r._id, from, to);
      const available = (counts.get(String(r._id))?.units ?? 0) * days;
      const any = await Booking.exists({ propertyId: r._id });
      return { r, m, available, any: Boolean(any) };
    }),
  );
  const figures = (m: { soldNights: number; roomRevenue: number; extrasRevenue: number }, available: number) => {
    const revenue = m.roomRevenue + m.extrasRevenue;
    return {
      revenue,
      expenses: 0,
      profit: revenue,
      occupancyRate: available > 0 ? m.soldNights / available : 0,
      adr: m.soldNights > 0 ? Math.round(m.roomRevenue / m.soldNights) : 0,
      revpar: available > 0 ? Math.round(m.roomRevenue / available) : 0,
    };
  };
  const total = perRow.reduce((a, x) => ({ soldNights: a.soldNights + x.m.soldNights, roomRevenue: a.roomRevenue + x.m.roomRevenue, extrasRevenue: a.extrasRevenue + x.m.extrasRevenue, available: a.available + x.available }), { soldNights: 0, roomRevenue: 0, extrasRevenue: 0, available: 0 });
  return {
    period: { from: new Date(period.from).toISOString(), to: new Date(period.to).toISOString() },
    hasData: perRow.some((x) => x.any),
    totals: figures(total, total.available),
    properties: perRow.map((x) => ({ propertyId: String(x.r._id), name: x.r.name, ...figures(x.m, x.available) })),
  };
}
