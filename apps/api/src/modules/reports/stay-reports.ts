import type { Types } from 'mongoose';
import { ACTIVE_BOOKING_STATUSES, REGISTRATION_FIELDS, daysBetween, eachDay, kpisOf, monthOf } from '@resort/shared';
import type { BookingSource, RegistrationField, ReportCell } from '@resort/shared';
import { withDeleted } from '../../tenancy/plugin';
import { dailyMetrics, sumDays } from '../bookings/metrics';
import type { PeriodMetrics } from '../bookings/metrics';
import { Booking } from '../bookings/models';
import { stayStateOf, todayInZone } from '../bookings/service';
import type { BookingRow } from '../bookings/service';
import { Employee, EmployeeDocument } from '../employees/models';
import { loadDepartments } from '../employees/service';
import type { EmployeeRow } from '../employees/service';
import { Guest } from '../guests/models';
import type { GuestDoc } from '../guests/models';
import { Unit } from '../properties/models';
import { MANY_DAYS, add, byLargest, columns, parts, share, sum, table } from './common';
import type { ReportBody, ReportRequest } from './common';
import { registrationColumns } from './models';

type Id = Types.ObjectId;

// ---------------------------------------------------------------------------
// Occupancy, ADR and RevPAR
// ---------------------------------------------------------------------------

export async function occupancyReport(r: ReportRequest): Promise<ReportBody> {
  const per = await Promise.all(r.properties.map(async (p) => ({ name: p.name, days: await dailyMetrics(p.propertyId, r.from, r.to, p.day.date, r.money) })));
  const row = (label: string, m: PeriodMetrics): ReportCell[] => {
    const k = kpisOf(m);
    return [label, m.soldNights, m.availableNights, k.occupancyRate, ...(r.money ? [m.roomRevenue, k.adr, k.revpar] : [])];
  };
  const spec = (first: string) => columns(first, 'sold:number', 'available:number', 'occupancy:percent', ...(r.money ? ['room_revenue:money', 'adr:money', 'revpar:money'] : []));
  const all = sumDays(per.flatMap((p) => p.days));
  const total = row('#total', all);
  const days = eachDay(r.from, r.to).map((d, i) => ({ label: d, m: sumDays(per.map((p) => p.days[i]!)) }));
  const months = [...new Set(days.map((d) => monthOf(d.label)))].map((label) => ({ label, m: sumDays(days.filter((d) => monthOf(d.label) === label).map((d) => d.m)) }));
  const kpis = kpisOf(all);
  const monthly = days.length === 1 || days.length > MANY_DAYS || r.by === 'month';
  return {
    figures: [
      { key: 'occupancy', format: 'percent', value: kpis.occupancyRate },
      { key: 'sold', format: 'number', value: all.soldNights },
      ...(r.money ? [{ key: 'adr', format: 'money' as const, value: kpis.adr }, { key: 'revpar', format: 'money' as const, value: kpis.revpar }] : []),
    ],
    chart: { key: 'occupancy', kind: monthly ? 'bars' : 'line', format: 'percent', labels: monthly ? 'month' : 'day', points: (monthly ? months : days).map(({ label, m }) => ({ label, value: kpisOf(m).occupancyRate })) },
    tables: [
      r.by === 'month' ? { key: 'months', columns: spec('month:month'), rows: months.map((x) => row(x.label, x.m)), total } : { key: 'days', columns: spec('day:day'), rows: days.map((x) => row(x.label, x.m)), total },
      ...(per.length > 1 ? [{ key: 'properties', columns: spec('property'), rows: per.map((p) => row(p.name, sumDays(p.days))), total }] : []),
    ],
    notes: ['occupancy', ...(r.properties.some((p) => p.day.date < r.to) ? ['future'] : [])],
  };
}

// ---------------------------------------------------------------------------
// Stays
// ---------------------------------------------------------------------------

type GuestRow = GuestDoc & { _id: Id };

/** One line per booked unit whose stay touches the period, cancelled ones left out, with who stays where. */
async function staysOf(r: ReportRequest) {
  const at = new Map(r.properties.map((p) => [String(p.propertyId), p]));
  const bookings = await Booking.find({ propertyId: { $in: r.properties.map((p) => p.propertyId) }, status: { $in: ACTIVE_BOOKING_STATUSES }, arrival: { $lte: r.to }, departure: { $gte: r.from } }).sort({ arrival: 1, confirmationNo: 1 }).lean<BookingRow[]>();
  const lines = bookings.flatMap((b) =>
    b.units.map((l) => ({
      b,
      l,
      property: at.get(String(b.propertyId))!,
      state: stayStateOf(b, l),
      arrival: l.stay?.checkedInOn ?? l.arrival ?? b.arrival,
      departure: l.stay?.leftOn ?? l.departure ?? b.departure,
    })),
  );
  const guestIds = new Set(lines.flatMap((x) => [String(x.b.guestId), ...(x.l.stay?.guestIds ?? []).map(String)]));
  const [guests, units] = await Promise.all([
    withDeleted(Guest.find({ _id: { $in: [...guestIds] } })).lean<GuestRow[]>(),
    withDeleted(Unit.find({ propertyId: { $in: r.properties.map((p) => p.propertyId) } })).select('name').lean<{ _id: Id; name: string }[]>(),
  ]);
  const guest = new Map(guests.map((g) => [String(g._id), g]));
  const unit = new Map(units.map((u) => [String(u._id), u.name]));
  return { lines, guest, unitName: (id: Id) => unit.get(String(id)) ?? '' };
}
const fullName = (g?: GuestRow): string => (g ? `${g.firstName} ${g.lastName}`.trim() : '');

export async function frontDeskReport(r: ReportRequest): Promise<ReportBody> {
  const { lines, guest, unitName } = await staysOf(r);
  const inside = (d: string) => d >= r.from && d <= r.to;
  const arrivals = lines.filter((x) => inside(x.arrival));
  const departures = lines.filter((x) => inside(x.departure)).sort((a, b) => a.departure.localeCompare(b.departure));
  // Someone who left on the first day was not in house that night.
  const inHouse = lines.filter((x) => x.state !== 'expected' && x.arrival <= r.to && x.departure > r.from);
  const list = (key: string, rows: typeof lines) =>
    table(key, ['booking', 'guest', 'phone', 'property', 'unit', 'arrival:day', 'departure:day', 'nights:number', 'adults:number+', 'children:number+', 'status'], rows.map((x) => {
      const g = guest.get(String(x.b.guestId));
      return [x.b.confirmationNo, fullName(g), g?.phone ?? '', x.property.name, unitName(x.l.unitId), x.arrival, x.departure, daysBetween(x.arrival, x.departure), x.l.adults, x.l.children, x.state === 'in_house' ? '#checked_in' : x.state === 'checked_out' ? '#checked_out' : '#confirmed'];
    }));
  const days = eachDay(r.from, r.to);
  const labels = days.length > 14 ? [...new Set(days.map(monthOf))] : days;
  const count = (rows: string[], label: string) => rows.filter((d) => d.startsWith(label)).length;
  return {
    figures: [{ key: 'arrivals', format: 'number', value: arrivals.length }, { key: 'departures', format: 'number', value: departures.length }, { key: 'in_house', format: 'number', value: inHouse.length }],
    chart: { key: 'movements', kind: 'bars', format: 'number', labels: days.length > 14 ? 'month' : 'day', names: ['#arrivals', '#departures'], points: labels.map((label) => ({ label, value: count(arrivals.map((x) => x.arrival), label), second: count(departures.map((x) => x.departure), label) })) },
    tables: [list('arrivals', arrivals), list('departures', departures), list('in_house', inHouse)],
    notes: [],
  };
}

export async function guestsReport(r: ReportRequest): Promise<ReportBody> {
  const { lines, guest } = await staysOf(r);
  const stays = lines.filter((x) => x.arrival >= r.from && x.arrival <= r.to);
  type Totals = { bookings: Set<string>; guests: number; nights: number };
  const group = (key: (x: (typeof stays)[number]) => string) => {
    const out = new Map<string, Totals>();
    for (const x of stays) {
      const t = out.get(key(x)) ?? { bookings: new Set<string>(), guests: 0, nights: 0 };
      t.bookings.add(String(x.b._id));
      t.guests += x.l.adults + x.l.children;
      t.nights += Math.max(0, daysBetween(x.arrival, x.departure));
      out.set(key(x), t);
    }
    return [...out];
  };
  const guests = sum(stays, (x) => x.l.adults + x.l.children);
  const nights = sum(stays, (x) => Math.max(0, daysBetween(x.arrival, x.departure)));
  const nationalities = group((x) => guest.get(String(x.b.guestId))?.nationality || '#not_set');
  const bookings = new Set(stays.map((x) => String(x.b._id))).size;
  const FIGURES = ['bookings:number+', 'guests:number+', 'nights:number+', 'share:percent'];
  const rows = (groups: [string, Totals][]) => groups.sort((a, b) => b[1].guests - a[1].guests || a[0].localeCompare(b[0])).map(([key, t]): ReportCell[] => [key, t.bookings.size, t.guests, t.nights, share(t.guests, guests)]);
  return {
    figures: [
      { key: 'bookings', format: 'number', value: bookings },
      { key: 'guests', format: 'number', value: guests },
      { key: 'nationalities', format: 'number', value: nationalities.filter(([k]) => k !== '#not_set').length },
      { key: 'average_stay', format: 'number', value: stays.length > 0 ? Math.round((nights / stays.length) * 10) / 10 : 0 },
    ],
    chart: parts('nationalities', 'number', 'country', new Map(nationalities.map(([k, t]) => [k, t.guests]))),
    tables: [table('nationalities', ['nationality:country', ...FIGURES], rows(nationalities)), table('sources', ['source', ...FIGURES], rows(group((x) => `#${x.b.source satisfies BookingSource}`)))],
    notes: [],
  };
}

export async function registrationReport(r: ReportRequest): Promise<ReportBody> {
  const [{ lines, guest, unitName }, fields] = await Promise.all([staysOf(r), registrationColumns()]);
  // Everyone who checked in: the person who booked and the ones registered with them. Nobody is listed twice for a unit.
  const people = lines
    .filter((x) => x.state !== 'expected' && x.arrival >= r.from && x.arrival <= r.to)
    .flatMap((x) => [...new Set(x.l.stay?.guestIds.length ? x.l.stay.guestIds.map(String) : [String(x.b.guestId)])].map((id) => ({ ...x, g: guest.get(id) })))
    .filter((x) => x.g);
  const value: Record<RegistrationField, (x: (typeof people)[number]) => ReportCell> = {
    full_name: (x) => fullName(x.g),
    first_name: (x) => x.g!.firstName,
    last_name: (x) => x.g!.lastName,
    nationality: (x) => x.g!.nationality,
    id_type: (x) => (x.g!.idType ? `#${x.g!.idType}` : ''),
    id_number: (x) => x.g!.idNumber,
    id_expiry: (x) => x.g!.idExpiry,
    date_of_birth: (x) => x.g!.dateOfBirth,
    phone: (x) => x.g!.phone,
    email: (x) => x.g!.email,
    address: (x) => x.g!.address,
    company: (x) => x.g!.company,
    property: (x) => x.property.name,
    unit: (x) => unitName(x.l.unitId),
    booking: (x) => x.b.confirmationNo,
    arrival: (x) => x.arrival,
    departure: (x) => x.departure,
    nights: (x) => daysBetween(x.arrival, x.departure),
    checked_in: (x) => (x.l.stay?.checkedInAt ? new Date(x.l.stay.checkedInAt).toLocaleString('sv-SE', { timeZone: x.property.timezone }).slice(0, 16) : ''),
  };
  const byNationality = new Map<string, number>();
  for (const x of people) add(byNationality, x.g!.nationality || '#not_set', 1);
  return {
    figures: [{ key: 'guests', format: 'number', value: people.length }, { key: 'nationalities', format: 'number', value: byLargest(byNationality).filter(([k]) => k !== '#not_set').length }],
    chart: parts('nationalities', 'number', 'country', byNationality),
    tables: [{ key: 'registration', columns: fields.map((key) => ({ key, format: REGISTRATION_FIELDS[key] })), rows: people.map((x) => fields.map((f) => value[f](x))) }],
    notes: ['registration'],
  };
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

export async function staffReport(r: ReportRequest): Promise<ReportBody> {
  const [employees, departments] = await Promise.all([
    Employee.find({ propertyId: { $in: r.properties.map((p) => p.propertyId) }, joiningDate: { $lte: r.to }, $or: [{ leavingDate: { $in: ['', null] } }, { leavingDate: { $gte: r.from } }] }).collation({ locale: 'en' }).sort({ firstName: 1, lastName: 1 }).lean<EmployeeRow[]>(),
    loadDepartments(),
  ]);
  const property = new Map(r.properties.map((p) => [String(p.propertyId), p]));
  const department = new Map(departments.map((d) => [String(d._id), d]));
  const nameOf = (e: EmployeeRow) => `${e.firstName} ${e.lastName}`;
  const byId = new Map(employees.map((e) => [String(e._id), e]));
  const papers = r.documents ? await EmployeeDocument.find({ employeeId: { $in: employees.filter((e) => e.status !== 'left').map((e) => e._id) }, expiryDate: { $gt: '', $lte: r.to } }).sort({ expiryDate: 1 }).lean<{ employeeId: Id; type: string; number: string; expiryDate: string }[]>() : [];
  const today = r.properties[0]?.day.calendarDay ?? todayInZone('Asia/Dubai');
  const byDepartment = new Map<string, number>();
  for (const e of employees) add(byDepartment, department.get(String(e.departmentId))?.name ?? '#not_set', 1);
  const expired = papers.filter((d) => d.expiryDate < today).length;
  return {
    figures: [{ key: 'staff', format: 'number', value: employees.length }, ...(r.documents ? [{ key: 'expired', format: 'number' as const, value: expired }, { key: 'expiring', format: 'number' as const, value: papers.length - expired }] : [])],
    chart: parts('departments', 'number', 'text', byDepartment),
    tables: [
      ...(r.documents
        ? [{ key: 'expiry', columns: columns('name', 'number', 'property', 'document', 'id_number', 'expiry:day', 'days_left:number'), rows: papers.map((d): ReportCell[] => { const e = byId.get(String(d.employeeId))!; return [nameOf(e), e.number, property.get(String(e.propertyId))!.name, `#${d.type}`, d.number, d.expiryDate, daysBetween(today, d.expiryDate)]; }) }]
        : []),
      {
        key: 'staff',
        columns: columns('number', 'name', 'property', 'department', 'designation', 'nationality:country', 'employment', 'joining:day', 'leaving:day', 'status'),
        rows: employees.map((e): ReportCell[] => { const d = department.get(String(e.departmentId)); return [e.number, nameOf(e), property.get(String(e.propertyId))!.name, d?.name ?? '', d?.designations.find((x) => String(x._id) === String(e.designationId))?.name ?? '', e.nationality, `#${e.employmentType}`, e.joiningDate, e.leavingDate, `#${e.status}`]; }),
      },
    ],
    notes: [],
  };
}
