import { Types } from 'mongoose';
import type { z } from 'zod';
import {
  BOOKING_SOURCES,
  COUNTRY_CODES,
  EMPLOYEE_STATUSES,
  EMPLOYMENT_TYPES,
  EXPENSE_METHODS,
  GUEST_TITLES,
  ID_TYPES,
  IMPORT_COLUMNS,
  PAYMENT_METHODS,
  confirmationNumber,
  createGuestSchema,
  daysBetween,
  eachDay,
  addDays,
  employeePaySchema,
  employeeSchema,
  expenseSchema,
  priceBooking,
  readChoice,
  readDay,
  readMoney,
  splitName,
} from '@resort/shared';
import type { ImportKind, TaxRule } from '@resort/shared';
import { writeAudit } from '../audit/service';
import { Booking, UnitNight } from '../bookings/models';
import { DEFAULT_TERMS, actor, loadTaxRules, lockNights, nextSequence, releaseLock } from '../bookings/service';
import type { PropertyInfo, Scope } from '../bookings/service';
import { Department, Employee } from '../employees/models';
import { createDepartment, createEmployee, loadDepartments, updatePay } from '../employees/service';
import type { Can } from '../employees/service';
import { Expense, ExpenseCategory, Vendor } from '../expenses/models';
import { createExpense, decideExpense, loadCategories } from '../expenses/service';
import { Guest } from '../guests/models';
import { matchKeys } from '../guests/service';
import { Unit } from '../properties/models';

type Id = Types.ObjectId;
export interface ImportContext {
  scope: Scope;
  property: PropertyInfo;
  can: Can;
  createMissing: boolean;
}
/** One row of the file, read by column. */
export class SheetRow {
  errors: string[] = [];
  constructor(
    private kind: ImportKind,
    private cells: string[],
    private mapping: Record<string, number>,
  ) {}
  private header(key: string): string {
    return IMPORT_COLUMNS[this.kind].find((c) => c.key === key)?.header ?? key;
  }
  fail(key: string, message: string): void {
    this.errors.push(`${this.header(key)}: ${message}`);
  }
  text(key: string): string {
    const i = this.mapping[key];
    return i === undefined ? '' : (this.cells[i] ?? '').trim();
  }
  private read<T>(key: string, reader: (text: string) => T | null, message: string): T | null {
    const text = this.text(key);
    if (!text) return null;
    const value = reader(text);
    if (value === null) this.fail(key, message);
    return value;
  }
  day = (key: string) => this.read(key, readDay, `"${this.text(key)}" is not a date like 15/03/2025`) ?? '';
  money = (key: string) => this.read(key, readMoney, `"${this.text(key)}" is not an amount`);
  choice = <T extends string>(key: string, choices: readonly T[]) => this.read(key, (v) => readChoice(v, choices), `use one of: ${choices.map((c) => c.replaceAll('_', ' ')).join(', ')}`);
  yes = (key: string) => this.read(key, (v) => (/^(yes|y|true|1|x)$/i.test(v) ? true : /^(no|n|false|0)$/i.test(v) ? false : null), 'write yes or no') ?? false;
  count = (key: string, otherwise: number) => this.read(key, (v) => (/^\d{1,2}$/.test(v) ? Number(v) : null), 'write a whole number') ?? otherwise;
  country = (key: string) => this.read(key, readCountry, `"${this.text(key)}" is not a country`) ?? '';
  /** The value a schema accepts; what it refuses becomes an error of the row. */
  check<S extends z.ZodType>(schema: S, input: z.input<S>, columns: Record<string, string> = {}): z.output<S> | null {
    const parsed = schema.safeParse(input);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? '');
      this.fail(columns[key] ?? key, issue.code === 'too_small' ? 'is missing or too short' : issue.message);
    }
    return null;
  }
}
export interface CheckedRow {
  name: string;
  detail: string;
  /** What saving this row would add besides the row itself. */
  creates?: string[];
  save: () => Promise<unknown>;
}
/** Checks every row (problems go to `row.errors`) and hands back how to save each one. Nothing is written before `save`. */
export type Importer = (ctx: ImportContext, rows: SheetRow[]) => Promise<CheckedRow[]>;

const lower = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();
const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
const COUNTRIES = new Map([...COUNTRY_CODES.flatMap((c) => [[c.toLowerCase(), c], [lower(countryNames.of(c) ?? c), c]] as [string, string][]), ['uae', 'AE'], ['emirati', 'AE'], ['uk', 'GB'], ['england', 'GB'], ['usa', 'US'], ['america', 'US'], ['ksa', 'SA']] as [string, string][]);
const readCountry = (text: string): string | null => COUNTRIES.get(lower(text)) ?? null;

/** Runs `make` once per name, also when several rows need it at the same time. */
function once<T>(make: (name: string) => Promise<T>): (name: string) => Promise<T> {
  const made = new Map<string, Promise<T>>();
  return (name) => {
    const key = lower(name);
    const running = made.get(key) ?? make(name.trim());
    made.set(key, running);
    return running;
  };
}

// ---------------------------------------------------------------------------
// Guests
// ---------------------------------------------------------------------------

interface KnownGuest {
  _id: Id;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  idNumberKey: string;
}
const loadGuests = () => Guest.find({}).select('firstName lastName phone email idNumberKey').lean<KnownGuest[]>();
const fullName = (g: { firstName: string; lastName: string }): string => lower(`${g.firstName} ${g.lastName}`);

const guests: Importer = async (_ctx, rows) => {
  const seen = new Map<string, string>();
  const keysOf = (g: Omit<KnownGuest, '_id'>): [string, string][] => [
    ...(g.email ? [[`e:${g.email}`, 'email'] as [string, string]] : []),
    ...(g.idNumberKey ? [[`i:${g.idNumberKey}`, 'ID number'] as [string, string]] : []),
    ...(g.phone ? [[`p:${g.phone}:${fullName(g)}`, 'name and phone'] as [string, string]] : []),
  ];
  for (const g of await loadGuests()) for (const [key] of keysOf(g)) seen.set(key, 'A guest');
  return rows.map((row) => {
    const { firstName, lastName } = splitName(row.text('firstName'), row.text('lastName'));
    if (firstName && !lastName) row.fail('lastName', 'is missing');
    const input = {
      firstName,
      lastName: lastName || '-',
      title: row.choice('title', GUEST_TITLES) ?? ('' as const),
      email: row.text('email'),
      phone: row.text('phone'),
      nationality: row.country('nationality'),
      idType: row.choice('idType', ID_TYPES) ?? ('' as const),
      idNumber: row.text('idNumber'),
      idExpiry: row.day('idExpiry'),
      dateOfBirth: row.day('dateOfBirth'),
      address: row.text('address'),
      company: row.text('company'),
      vip: row.yes('vip'),
      tags: row.text('tags').split(/[,;]/).map((t) => t.trim()).filter(Boolean),
      notes: row.text('notes'),
    };
    const guest = row.check(createGuestSchema, input);
    if (guest) {
      const keys = keysOf({ firstName, lastName, ...matchKeys(guest) });
      const known = keys.find(([key]) => seen.has(key));
      if (known) row.errors.push(`${seen.get(known[0])} with this ${known[1]} already exists`);
      for (const [key] of keys) if (!seen.has(key)) seen.set(key, 'A row above');
    }
    return { name: `${firstName} ${lastName}`.trim(), detail: input.email || input.phone, save: () => Guest.create({ ...guest, ...matchKeys(guest!) }) };
  });
};

// ---------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------

const employees: Importer = async ({ scope, can, createMissing }, rows) => {
  const [departments, known] = await Promise.all([loadDepartments(), Employee.find({}).select('number firstName lastName joiningDate').lean<{ number: string; firstName: string; lastName: string; joiningDate: string }[]>()]);
  const byName = new Map(departments.map((d) => [lower(d.name), d]));
  const numbers = new Set(known.map((e) => e.number));
  const people = new Set(known.map((e) => `${fullName(e)}:${e.joiningDate}`));
  const pays = can('payroll.view', scope.propertyId);

  // A department or designation of the file is added when the first row that needs it is saved.
  const wanted = new Map<string, { name: string; designations: Map<string, string> }>();
  const ready = once(async (name) => {
    const want = wanted.get(lower(name))!;
    if (!byName.has(lower(name))) await createDepartment({ name, active: true, designations: [...want.designations.values()].map((d) => ({ name: d, active: true })) });
    else {
      const before = byName.get(lower(name))!;
      const missing = [...want.designations.values()].filter((d) => !before.designations.some((x) => lower(x.name) === lower(d)));
      if (missing.length > 0) {
        await Department.updateOne({ _id: before._id }, { $push: { designations: { $each: missing.map((d) => ({ name: d, active: true })) } } });
        await writeAudit({ action: 'department.update', entity: 'department', entityId: String(before._id), changes: [{ field: 'designations', from: null, to: missing }] });
      }
    }
    return (await loadDepartments()).find((d) => lower(d.name) === lower(name))!;
  });

  return rows.map((row) => {
    const { firstName, lastName } = splitName(row.text('firstName'), row.text('lastName'));
    if (firstName && !lastName) row.fail('lastName', 'is missing');
    const department = row.text('department');
    const designation = row.text('designation');
    const found = byName.get(lower(department));
    const job = found?.designations.find((d) => lower(d.name) === lower(designation));
    const creates: string[] = [];
    if (department && !found) {
      if (createMissing) creates.push(department);
      else row.fail('department', `"${department}" does not exist`);
    } else if (found && !found.active) row.fail('department', `"${department}" is switched off`);
    if (designation && !job) {
      if (createMissing) creates.push(`${department}: ${designation}`);
      else if (found) row.fail('designation', `"${designation}" does not exist in ${found.name}`);
    } else if (job && !job.active) row.fail('designation', `"${designation}" is switched off`);
    if (department.length > 80) row.fail('department', 'is longer than 80 characters');
    if (designation.length > 80) row.fail('designation', 'is longer than 80 characters');

    const leavingDate = row.day('leavingDate');
    const joiningDate = row.day('joiningDate');
    // The ids are filled in when the department is known; any valid one passes the check.
    const placeholder = String(scope.propertyId);
    const input = row.check(employeeSchema, {
      number: row.text('number'),
      firstName,
      lastName: lastName || '-',
      phone: row.text('phone'),
      email: row.text('email'),
      nationality: row.country('nationality'),
      dateOfBirth: row.day('dateOfBirth'),
      address: row.text('address'),
      emergencyName: row.text('emergencyName'),
      emergencyPhone: row.text('emergencyPhone'),
      propertyId: placeholder,
      departmentId: placeholder,
      employmentType: row.choice('employmentType', EMPLOYMENT_TYPES) ?? 'full_time',
      joiningDate: joiningDate || '2000-01-01',
      status: row.choice('status', EMPLOYEE_STATUSES) ?? (leavingDate ? 'left' : 'active'),
      leavingDate,
      notes: row.text('notes'),
    });
    if (input?.number) {
      if (numbers.has(input.number)) row.fail('number', 'another employee has this number');
      numbers.add(input.number);
    }
    const person = `${lower(`${firstName} ${lastName}`)}:${joiningDate}`;
    if (joiningDate && people.has(person)) row.errors.push('An employee with this name and joining date already exists');
    people.add(person);

    const hasPay = ['basic', 'housing', 'transport', 'other', 'iban'].some((k) => row.text(k));
    if (hasPay && !pays) row.errors.push('You do not have access to salaries: leave the salary and IBAN columns out');
    const pay = hasPay ? row.check(employeePaySchema, { basic: row.money('basic') ?? 0, housing: row.money('housing') ?? 0, transport: row.money('transport') ?? 0, other: row.money('other') ?? 0, iban: row.text('iban') }) : null;

    if (row.errors.length === 0) {
      const want = wanted.get(lower(department)) ?? { name: department, designations: new Map<string, string>() };
      if (designation) want.designations.set(lower(designation), want.designations.get(lower(designation)) ?? designation);
      wanted.set(lower(department), want);
    }
    return {
      name: `${firstName} ${lastName}`.trim(),
      detail: [department, designation].filter(Boolean).join(', '),
      creates,
      save: async () => {
        const at = await ready(department);
        const designationId = designation ? String(at.designations.find((d) => lower(d.name) === lower(designation))!._id) : null;
        const saved = await createEmployee(scope.orgId, { ...input!, departmentId: String(at._id), designationId }, can);
        if (pay) await updatePay(saved, pay);
      },
    };
  });
};

// ---------------------------------------------------------------------------
// Past bookings
// ---------------------------------------------------------------------------

/** A price that is known only as a total. The percentage taxes of the property are taken out of it, as they were in it. */
function priceOfTotal(key: string, stay: { arrival: string; departure: string; adults: number; children: number }, total: number, rules: TaxRule[]) {
  const nights = eachDay(stay.arrival, addDays(stay.departure, -1));
  const rate = Math.floor(total / nights.length);
  const fixedNights = Object.fromEntries(nights.map((d, i) => [d, { rate: i === 0 ? total - rate * (nights.length - 1) : rate, source: 'custom' as const, extraGuests: 0 }]));
  const taxRules = rules.filter((t) => t.enabled && t.kind === 'percentage').map((t) => ({ ...t, inclusive: true, compound: false }));
  const plan = { baseRate: 0, weekendRate: null, weekendDays: [], seasonalOverrides: [], extraAdult: 0, extraChild: 0 };
  return { taxRules, pricing: priceBooking({ arrival: stay.arrival, departure: stay.departure, units: [{ key, adults: stay.adults, children: stay.children, occupancy: stay.adults, plan, fixedNights }], extras: [], discount: null, taxes: taxRules }) };
}

const bookings: Importer = async ({ scope, property }, rows) => {
  const PAST = ['checked_out', 'cancelled', 'no_show'] as const;
  const units = await Unit.find({ propertyId: scope.propertyId }).select('name unitTypeId').lean<{ _id: Id; name: string; unitTypeId: Id }[]>();
  const unitByName = new Map(units.map((u) => [lower(u.name), u]));
  const [taxes, known, taken, { by, userId }] = await Promise.all([
    loadTaxRules(scope),
    loadGuests(),
    Booking.find({ propertyId: scope.propertyId, confirmationNo: { $in: rows.map((r) => r.text('reference')).filter(Boolean) } }).select('confirmationNo').lean<{ confirmationNo: string }[]>(),
    actor(),
  ]);
  const references = new Set(taken.map((b) => b.confirmationNo));

  // The guest a row is about: by email, by phone and name, or by name alone when the file gives nothing else.
  const guestIds = new Map<string, Id>();
  const names = new Map<string, Id | null>();
  for (const g of known) {
    if (g.email) guestIds.set(`e:${g.email}`, g._id);
    if (g.phone) guestIds.set(`p:${g.phone}:${fullName(g)}`, g._id);
    names.set(fullName(g), names.has(fullName(g)) ? null : g._id);
  }
  const making = new Map<string, Promise<Id>>();
  const guestFor = (g: ReturnType<typeof createGuestSchema.parse>): Promise<Id> => {
    const keys = [...(g.email ? [`e:${g.email}`] : []), ...(g.phone ? [`p:${g.phone}:${fullName(g)}`] : [])];
    const found = keys.map((k) => guestIds.get(k)).find(Boolean) ?? (keys.length === 0 ? names.get(fullName(g)) : undefined);
    if (found) return Promise.resolve(found);
    if (keys.length === 0) keys.push(`n:${fullName(g)}`);
    const running = keys.map((k) => making.get(k)).find(Boolean) ?? Guest.create({ ...g, ...matchKeys(g) }).then((doc) => doc._id);
    for (const k of keys) making.set(k, running);
    return running;
  };

  const stays = rows.map((row) => ({ unit: unitByName.get(lower(row.text('unit'))), arrival: row.day('arrival'), departure: row.day('departure') }));
  const from = stays.map((s) => s.arrival).filter(Boolean).sort()[0] ?? '';
  const held = new Set(
    (await UnitNight.find({ propertyId: scope.propertyId, unitId: { $in: stays.flatMap((s) => (s.unit ? [s.unit._id] : [])) }, date: { $gte: from, $lt: property.day.date } }).select('unitId date').lean<{ unitId: Id; date: string }[]>()).map((n) => `${String(n.unitId)}|${n.date}`),
  );

  return rows.map((row, i) => {
    const { unit, arrival, departure } = stays[i]!;
    if (row.text('unit') && !unit) row.fail('unit', `"${row.text('unit')}" does not exist`);
    const { firstName, lastName } = splitName(row.text('guest'), '');
    if (firstName && !lastName) row.fail('guest', 'write the first and the last name');
    const guest = row.check(createGuestSchema, { firstName, lastName: lastName || '-', email: row.text('email'), phone: row.text('phone'), nationality: row.country('nationality') }, { firstName: 'guest', lastName: 'guest' });

    const nights = arrival && departure ? daysBetween(arrival, departure) : 0;
    if (arrival && departure && nights < 1) row.fail('departure', 'must be after the arrival');
    else if (nights > 365) row.fail('departure', 'a stay cannot be longer than 365 nights');
    if (departure > property.day.date) row.fail('departure', 'only stays that are over can be imported');

    const status = row.choice('status', PAST) ?? 'checked_out';
    const source = row.choice('source', BOOKING_SOURCES) ?? 'direct';
    const method = row.choice('method', PAYMENT_METHODS);
    const total = row.money('total') ?? 0;
    const paid = row.money('paid') ?? 0;
    if (paid > total) row.fail('paid', 'is more than the total');
    if (paid > 0 && !row.text('method')) row.fail('method', 'is missing');
    const adults = row.count('adults', 1);
    const children = row.count('children', 0);
    if (adults < 1) row.fail('adults', 'must be at least 1');
    if (row.text('notes').length > 2000) row.fail('notes', 'is longer than 2000 characters');

    const reference = row.text('reference');
    if (reference.length > 40) row.fail('reference', 'is longer than 40 characters');
    // A number this property gives itself could be given a second time.
    else if (reference.toUpperCase().startsWith(`${property.code.toUpperCase()}-`)) row.fail('reference', `numbers that start with ${property.code}- are given by Resort OS`);
    else if (reference && references.has(reference)) row.fail('reference', 'another booking has it');
    references.add(reference);

    if (unit && row.errors.length === 0 && status === 'checked_out') {
      const keys = eachDay(arrival, addDays(departure, -1)).map((d) => `${String(unit._id)}|${d}`);
      if (keys.some((k) => held.has(k))) row.fail('unit', `${unit.name} already has a booking on these nights`);
      else for (const k of keys) held.add(k);
    }

    return {
      name: row.text('guest'),
      detail: [row.text('unit'), arrival && departure ? `${arrival} – ${departure}` : ''].filter(Boolean).join(', '),
      save: async () => {
        const guestId = await guestFor(guest!);
        const { pricing, taxRules } = priceOfTotal(String(unit!._id), { arrival, departure, adults, children }, total, taxes);
        const year = Number(arrival.slice(0, 4));
        const sequence = reference ? 0 : await nextSequence(scope, `booking:${year}`);
        const _id = new Types.ObjectId();
        const stayed = status === 'checked_out';
        // Late morning on the day at the property, and never later than now.
        const at = (day: string) => new Date(Math.min(Date.parse(`${day}T08:00:00Z`), Date.now()));
        const stay = stayed ? { checkedInAt: at(arrival), checkedInBy: by, checkedOutAt: at(departure), checkedOutBy: by, checkedInOn: arrival, leftOn: departure, keyNumber: '', guestIds: [], moves: [] } : null;
        const lockId = stayed ? await lockNights(scope, _id, eachDay(arrival, addDays(departure, -1)).map((date) => ({ unitId: String(unit!._id), date }))) : null;
        try {
          await Booking.create({
            ...scope,
            _id,
            confirmationNo: reference || confirmationNumber(property.code, year, sequence),
            year,
            sequence,
            status,
            source,
            guestId,
            arrival,
            departure,
            nights,
            units: [{ unitId: unit!._id, unitTypeId: unit!.unitTypeId, ratePlanId: null, adults, children, arrival, departure, stay }],
            pricing,
            taxRules,
            total: pricing.grandTotal,
            paid,
            balance: stayed ? total - paid : 0,
            openBalance: stayed && paid < total ? { amount: total - paid, reason: 'Imported', at: at(departure), by } : null,
            payments: paid > 0 && method ? [{ kind: 'payment', amount: paid, method, reference: '', at: at(stayed ? departure : arrival), by, userId }] : [],
            notes: row.text('notes'),
            adults,
            children,
            terms: DEFAULT_TERMS,
            // What was kept is the fee.
            cancellation: stayed ? null : { at: at(arrival), on: arrival, reason: 'Imported', kind: status, penalty: paid, waived: false, refundDue: 0, settlement: 'refund' },
          });
        } catch (e) {
          if (lockId) await releaseLock(lockId);
          throw e;
        }
        if (stayed) await Guest.updateOne({ _id: guestId }, { $inc: { stayCount: 1, totalSpend: total } });
      },
    };
  });
};

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

const expenses: Importer = async ({ scope, property, can, createMissing }, rows) => {
  const [categories, vendors, { userId }] = await Promise.all([loadCategories(scope), Vendor.find({ propertyId: scope.propertyId }).lean<{ _id: Id; name: string; active: boolean }[]>(), actor()]);
  const names = new Map(categories.map((c) => [String(c._id), c.name]));
  const byName = new Map<string, (typeof categories)[number] | 'several'>();
  for (const c of categories) {
    if (c.parentId) byName.set(lower(`${names.get(String(c.parentId))}: ${c.name}`), c);
    byName.set(lower(c.name), byName.has(lower(c.name)) ? 'several' : c);
  }
  const vendorByName = new Map(vendors.map((v) => [lower(v.name), v]));
  const days = rows.map((r) => readDay(r.text('date')) ?? '').filter(Boolean).sort();
  const same = (e: { date: string; categoryId: unknown; amount: number; notes: string }) => `${e.date}|${String(e.categoryId)}|${e.amount}|${lower(e.notes)}`;
  const known = new Set((await Expense.find({ propertyId: scope.propertyId, date: { $gte: days[0] ?? '9999', $lte: days.at(-1) ?? '' } }).select('date categoryId amount notes').lean<{ date: string; categoryId: Id; amount: number; notes: string }[]>()).map(same));
  const who = { userId: userId!, all: true, create: true, approve: can('expenses.approve', scope.propertyId), override: can('expenses.override', scope.propertyId) };

  const trace = (entity: string, id: Id, name: string) => writeAudit({ action: `${entity}.create`, entity, entityId: String(id), propertyId: String(scope.propertyId), changes: [{ field: 'name', from: null, to: name }] });
  const newCategory = once(async (name) => {
    const doc = await ExpenseCategory.create({ ...scope, name });
    await trace('expense_category', doc._id, name);
    return doc._id;
  });
  const newVendor = once(async (name) => {
    const doc = await Vendor.create({ ...scope, name });
    await trace('vendor', doc._id, name);
    return doc._id;
  });

  return rows.map((row) => {
    const creates: string[] = [];
    const categoryName = row.text('category');
    const category = byName.get(lower(categoryName));
    if (category === 'several') row.fail('category', `there are several called "${categoryName}": write it as "Group: ${categoryName}"`);
    else if (category && !category.active) row.fail('category', `"${categoryName}" is switched off`);
    else if (categoryName && !category) {
      if (!createMissing) row.fail('category', `"${categoryName}" does not exist`);
      else if (categoryName.length > 80) row.fail('category', 'is longer than 80 characters');
      else creates.push(categoryName);
    }
    const vendorName = row.text('vendor');
    const vendor = vendorByName.get(lower(vendorName));
    if (vendor && !vendor.active) row.fail('vendor', `"${vendorName}" is switched off`);
    else if (vendorName && !vendor) {
      if (!createMissing) row.fail('vendor', `"${vendorName}" does not exist`);
      else if (vendorName.length > 80) row.fail('vendor', 'is longer than 80 characters');
      else creates.push(vendorName);
    }
    const categoryId = category && category !== 'several' ? String(category._id) : null;
    const date = row.day('date');
    const method = row.choice('method', EXPENSE_METHODS);
    const paidOn = row.day('paidOn');
    if (paidOn && !row.text('method')) row.fail('method', 'is missing');
    const latest = property.day.date > property.day.calendarDay ? property.day.date : property.day.calendarDay;
    if (date > latest) row.fail('date', 'this day is still to come');
    if (paidOn > latest) row.fail('paidOn', 'this day is still to come');
    const amount = row.money('amount');
    const input = row.check(expenseSchema, {
      date: date || latest,
      categoryId: categoryId ?? String(scope.propertyId),
      vendorId: vendor ? String(vendor._id) : null,
      amount: amount ?? 1,
      vat: row.money('vat') ?? 0,
      vatRecoverable: row.yes('vatRecoverable'),
      // With a payment method it was paid; without a day, on the day of the expense.
      paid: method !== null,
      method,
      paidOn: method ? paidOn || date || latest : null,
      notes: row.text('notes'),
    });
    if (input && categoryId && known.has(same(input))) row.errors.push('An expense with this date, category, amount and note already exists');
    return {
      name: categoryName,
      detail: [vendorName, date].filter(Boolean).join(', '),
      creates,
      save: async () => {
        const saved = await createExpense(scope, property, { ...input!, categoryId: categoryId ?? String(await newCategory(categoryName)), vendorId: vendor ? String(vendor._id) : vendorName ? String(await newVendor(vendorName)) : null });
        if (saved.status === 'pending' && who.override) await decideExpense(scope, saved, { decision: 'approve', updatedAt: saved.updatedAt.toISOString() }, who);
      },
    };
  });
};

export const IMPORTERS: Record<ImportKind, Importer> = { guests, employees, bookings, expenses };
