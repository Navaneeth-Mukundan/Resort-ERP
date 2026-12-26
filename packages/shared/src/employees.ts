import { z } from 'zod';
import { ibanField, monthOf } from './expenses';
import { COUNTRY_CODES, phoneField } from './guests';
import type { Fils } from './money';
import { addDays, daysBetween } from './rates';
import type { DateString } from './rates';

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export const EMPLOYEE_STATUSES = ['active', 'suspended', 'left'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];
export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'temporary'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const EMPLOYEE_DOCUMENT_TYPES = ['passport', 'visa', 'emirates_id', 'labour_card', 'contract'] as const;
export type EmployeeDocumentType = (typeof EMPLOYEE_DOCUMENT_TYPES)[number];
/** Enough for the front and back of a card, or a passport and its visa page. */
export const MAX_DOCUMENT_FILES = 4;

export const ATTENDANCE_STATUSES = ['present', 'absent', 'half_day', 'off', 'leave'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
/** Overtime only goes with a day that was worked. */
export const canHaveOvertime = (status: AttendanceStatus | null): boolean => status === 'present' || status === 'half_day';

export const LEAVE_TYPES = ['annual', 'sick', 'unpaid', 'other'] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
export const LEAVE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

/** Departments an organization starts with. Everything can be renamed, added to or switched off. */
export const DEFAULT_DEPARTMENTS: readonly { name: string; designations: readonly string[] }[] = [
  { name: 'Front office', designations: ['Front office manager', 'Receptionist', 'Concierge', 'Night auditor'] },
  { name: 'Housekeeping', designations: ['Housekeeping supervisor', 'Room attendant', 'Laundry attendant'] },
  { name: 'Food and beverage', designations: ['Restaurant supervisor', 'Chef', 'Cook', 'Waiter'] },
  { name: 'Maintenance', designations: ['Maintenance supervisor', 'Technician', 'Pool attendant', 'Gardener'] },
  { name: 'Security', designations: ['Security guard'] },
  { name: 'Administration', designations: ['Property manager', 'HR officer', 'Accountant', 'Driver'] },
];

// ---------------------------------------------------------------------------
// Document expiry
// ---------------------------------------------------------------------------

/** HR and the owner are told this many days before a document expires. */
export const EXPIRY_ALERT_DAYS = [60, 30, 7] as const;

/** Days until a document expires; negative once it has. */
export const daysLeft = (expiry: DateString, today: DateString): number => daysBetween(today, expiry);

/** The closest alert a document has reached: 60, 30 or 7, also after it expired. Null while there is time. */
export const expiryAlert = (expiry: DateString, today: DateString): number | null => {
  if (!expiry) return null;
  const left = daysLeft(expiry, today);
  return EXPIRY_ALERT_DAYS.filter((d) => left <= d).at(-1) ?? null;
};

// ---------------------------------------------------------------------------
// Leave
// ---------------------------------------------------------------------------

export interface LeaveRules {
  /** Annual leave for a full year of service, in calendar days. Earned month by month. */
  annualDays: number;
  /** In the first year nothing can be taken before this many months... */
  firstYearAfterMonths: number;
  /** ...and from then on this many days are earned for each month since joining. */
  firstYearDaysPerMonth: number;
  /** Days of a year can be taken until the end of the next one. Of older days, this many are kept. */
  carryOverDays: number;
  /** Sick leave in a year of service: fully paid first, then half paid, the rest unpaid. */
  sickDays: number;
  sickFullPayDays: number;
  sickHalfPayDays: number;
  /** Sick leave starts after probation. */
  sickAfterMonths: number;
}

/**
 * Starting values from the UAE labour law (Federal Decree-Law 33 of 2021, annual leave and sick leave). They are a
 * starting point, not advice: they stay marked "verify with HR" until someone confirms them. The law leaves the
 * carry-over to the employer.
 */
export const UAE_LEAVE_RULES: LeaveRules = { annualDays: 30, firstYearAfterMonths: 6, firstYearDaysPerMonth: 2, carryOverDays: 15, sickDays: 90, sickFullPayDays: 15, sickHalfPayDays: 30, sickAfterMonths: 6 };

/** The same day `months` later, or the last day of a shorter month. */
export function addMonths(day: DateString, months: number): DateString {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m + months, 0));
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last.getUTCDate()))).toISOString().slice(0, 10);
}
/** Full months of service on `day`. */
export function monthsOfService(joining: DateString, day: DateString): number {
  if (day < joining) return 0;
  const n = (Number(day.slice(0, 4)) - Number(joining.slice(0, 4))) * 12 + Number(day.slice(5, 7)) - Number(joining.slice(5, 7));
  return addMonths(joining, n) > day ? n - 1 : n;
}

/** Leave counts calendar days, both days included, as the labour law does. */
export const leaveDays = (from: DateString, to: DateString): number => daysBetween(from, to) + 1;
const max = (a: string, b: string) => (a > b ? a : b);
const min = (a: string, b: string) => (a < b ? a : b);

export interface LeavePeriod {
  type: LeaveType;
  from: DateString;
  to: DateString;
  status: LeaveStatus;
}
/** Days of one type and status inside a period, both days included. */
const daysIn = (leaves: readonly LeavePeriod[], type: LeaveType, status: LeaveStatus, from: DateString, to: DateString): number =>
  leaves.reduce((n, l) => (l.type === type && l.status === status ? n + Math.max(0, leaveDays(max(l.from, from), min(l.to, to))) : n), 0);

/** Annual leave earned in this many months of service, before anything is taken or lapses. */
export function annualLeaveEarned(months: number, rules: LeaveRules): number {
  if (months < 12) return months < rules.firstYearAfterMonths ? 0 : months * rules.firstYearDaysPerMonth;
  return (months * rules.annualDays) / 12;
}

export interface LeaveBalance {
  /** The year of service the figures belong to. */
  yearFrom: DateString;
  yearTo: DateString;
  annual: {
    /** Left from earlier years, or the opening balance. */
    carried: number;
    earned: number;
    /** Approved days up to today. */
    taken: number;
    /** Approved days still to come. */
    booked: number;
    /** Asked for and not decided. Not taken off yet. */
    pending: number;
    /** What can still be taken today. Negative when more was approved than earned. */
    available: number;
  };
  sick: { entitled: number; taken: number; available: number; fullPay: number; halfPay: number; noPay: number };
  unpaid: number;
  other: number;
}

export interface LeaveService {
  joiningDate: DateString;
  /** The balance someone had at the start of a day, for staff who were there before the system. */
  opening?: { date: DateString; days: number } | null;
}

/** What an employee has earned and taken on `today`. Worked out from the joining date each time, so nothing can drift. */
export function leaveBalance({ joiningDate, opening }: LeaveService, leaves: readonly LeavePeriod[], rules: LeaveRules, today: DateString): LeaveBalance {
  const earnedBy = (day: DateString) => annualLeaveEarned(monthsOfService(joiningDate, day), rules);
  const years = Math.floor(monthsOfService(joiningDate, today) / 12);
  const [yearFrom, next] = [addMonths(joiningDate, years * 12), addMonths(joiningDate, years * 12 + 12)];

  let since = opening?.date ?? joiningDate;
  let carried = opening?.days ?? 0;
  for (let year = 1; year <= years; year++) {
    const end = addMonths(joiningDate, year * 12);
    if (end <= since) continue;
    const thisYear = earnedBy(end) - earnedBy(addMonths(joiningDate, (year - 1) * 12));
    const left = carried + earnedBy(end) - earnedBy(since) - daysIn(leaves, 'annual', 'approved', since, addDays(end, -1));
    carried = Math.min(left, thisYear + rules.carryOverDays);
    since = end;
  }
  const earned = earnedBy(today) - earnedBy(since);
  const taken = daysIn(leaves, 'annual', 'approved', since, today);
  const booked = daysIn(leaves, 'annual', 'approved', max(addDays(today, 1), since), '9999-12-31');
  const round = (n: number) => Math.round(n * 100) / 100;

  const sick = daysIn(leaves, 'sick', 'approved', yearFrom, addDays(next, -1));
  const entitled = monthsOfService(joiningDate, today) >= rules.sickAfterMonths ? rules.sickDays : 0;
  const fullPay = entitled ? Math.min(sick, rules.sickFullPayDays) : 0;
  const halfPay = entitled ? Math.min(sick - fullPay, rules.sickHalfPayDays) : 0;
  return {
    yearFrom,
    yearTo: addDays(next, -1),
    annual: { carried: round(carried), earned: round(earned), taken, booked, pending: daysIn(leaves, 'annual', 'pending', since, '9999-12-31'), available: round(carried + earned - taken - booked) },
    sick: { entitled, taken: sick, available: Math.max(0, entitled - sick), fullPay, halfPay, noPay: sick - fullPay - halfPay },
    unpaid: daysIn(leaves, 'unpaid', 'approved', yearFrom, addDays(next, -1)),
    other: daysIn(leaves, 'other', 'approved', yearFrom, addDays(next, -1)),
  };
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const id = z.string().regex(/^[0-9a-f]{24}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && addDays(d, 0) === d, 'This is not a day');
const optionalDay = z.union([z.literal(''), day]);
const line = (length: number) => z.string().trim().max(length).default('');
const name = z.string().trim().min(1).max(60);

export const employeeSchema = z
  .object({
    /** Empty: the next number of the property. */
    number: z.string().trim().toUpperCase().max(20).default(''),
    firstName: name,
    lastName: name,
    phone: phoneField.default(''),
    email: z.union([z.literal(''), z.string().trim().toLowerCase().pipe(z.email().max(160))]).default(''),
    nationality: z.union([z.literal(''), z.enum(COUNTRY_CODES as [string, ...string[]])]).default(''),
    dateOfBirth: optionalDay.default(''),
    address: line(300),
    emergencyName: line(120),
    emergencyPhone: phoneField.default(''),
    /** The account this person signs in with. Null unlinks it; left out, it stays as it is. */
    userId: id.nullable().optional(),
    propertyId: id,
    departmentId: id,
    designationId: id.nullable().default(null),
    employmentType: z.enum(EMPLOYMENT_TYPES).default('full_time'),
    joiningDate: day,
    status: z.enum(EMPLOYEE_STATUSES).default('active'),
    /** The last working day. */
    leavingDate: optionalDay.default(''),
    leaveOpening: z.object({ date: day, days: z.number().min(-365).max(365) }).strict().nullable().default(null),
    notes: line(2000),
  })
  .strict()
  .superRefine((e, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (e.status === 'left' && !e.leavingDate) issue('leavingDate', 'Enter the last working day');
    if (e.leavingDate && e.leavingDate < e.joiningDate) issue('leavingDate', 'This is before the joining date');
    if (e.leaveOpening && e.leaveOpening.date < e.joiningDate) issue('leaveOpening', 'This is before the joining date');
    if (e.dateOfBirth && e.dateOfBirth >= e.joiningDate) issue('dateOfBirth', 'This is after the joining date');
  });
export type EmployeeInput = z.input<typeof employeeSchema>;

const fils = z.number().int().min(0).max(1_000_000_00).default(0);
export const employeePaySchema = z
  .object({
    basic: fils,
    housing: fils,
    transport: fils,
    other: fils,
    bankName: line(80),
    iban: ibanField.default(''),
    /** The bank's 9-digit routing code in the WPS file. */
    routingCode: z.union([z.literal(''), z.string().trim().regex(/^\d{9}$/)]).default(''),
    /** The 14-digit personal number the ministry gave the employee. */
    wpsPersonId: z.union([z.literal(''), z.string().trim().regex(/^\d{14}$/)]).default(''),
  })
  .strict();
export type EmployeePayInput = z.input<typeof employeePaySchema>;
export type EmployeePay = z.output<typeof employeePaySchema>;
export const grossPay = (p: Pick<EmployeePay, 'basic' | 'housing' | 'transport' | 'other'>): Fils => p.basic + p.housing + p.transport + p.other;

const documentFields = z.object({ number: z.string().trim().max(60).default(''), issueDate: optionalDay.default(''), expiryDate: optionalDay.default('') });
const datesInOrder = (d: { issueDate: string; expiryDate: string }) => !d.issueDate || !d.expiryDate || d.issueDate < d.expiryDate;
const order = { path: ['expiryDate'], message: 'This is before the issue date' };
/** A new document takes the place of the one of the same type. */
export const employeeDocumentSchema = documentFields.extend({ type: z.enum(EMPLOYEE_DOCUMENT_TYPES) }).strict().refine(datesInOrder, order);
export type EmployeeDocumentInput = z.input<typeof employeeDocumentSchema>;
export const updateEmployeeDocumentSchema = documentFields.strict().refine(datesInOrder, order);
export type UpdateEmployeeDocumentInput = z.input<typeof updateEmployeeDocumentSchema>;

const title = z.string().trim().min(1).max(80);
const unique = (names: string[]) => new Set(names.map((n) => n.toLowerCase())).size === names.length;
/** A designation without an id is new; one that is left out is removed. */
export const departmentSchema = z
  .object({ name: title, active: z.boolean().default(true), designations: z.array(z.object({ id: id.optional(), name: title, active: z.boolean().default(true) }).strict()).max(50).default([]) })
  .strict()
  .refine((d) => unique(d.designations.map((x) => x.name)), { path: ['designations'], message: 'Two designations have the same name' });
export type DepartmentInput = z.input<typeof departmentSchema>;

const count = (most: number) => z.number().min(0).max(most);
export const leaveRulesSchema = z
  .object({
    annualDays: count(365),
    firstYearAfterMonths: count(12).int(),
    firstYearDaysPerMonth: count(31),
    carryOverDays: count(365),
    sickDays: count(365),
    sickFullPayDays: count(365),
    sickHalfPayDays: count(365),
    sickAfterMonths: count(12).int(),
    /** Someone checked them with HR. */
    verified: z.boolean(),
  })
  .strict()
  .refine((r) => r.sickFullPayDays + r.sickHalfPayDays <= r.sickDays, { path: ['sickDays'], message: 'The paid days are more than the sick days' });
export type LeaveRulesInput = z.input<typeof leaveRulesSchema>;

export const leaveRequestSchema = z
  .object({ employeeId: id, type: z.enum(LEAVE_TYPES), from: day, to: day, reason: line(500) })
  .strict()
  .refine((l) => l.from <= l.to, { path: ['to'], message: 'This is before the first day' })
  .refine((l) => leaveDays(l.from, l.to) <= 366, { path: ['to'], message: 'A request covers at most a year' });
export type LeaveRequestInput = z.input<typeof leaveRequestSchema>;

export const decideLeaveSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve') }).strict(),
  z.object({ decision: z.enum(['reject', 'cancel']), reason: z.string().trim().min(3).max(500) }).strict(),
]);
export type DecideLeaveInput = z.input<typeof decideLeaveSchema>;

export const saveAttendanceSchema = z
  .object({
    date: day,
    entries: z
      .array(
        z
          .object({ employeeId: id, /** Null takes the mark away. */ status: z.enum(ATTENDANCE_STATUSES).nullable(), overtimeHours: z.number().min(0).max(16).multipleOf(0.25).default(0) })
          .strict()
          .refine((e) => e.overtimeHours === 0 || canHaveOvertime(e.status), { path: ['overtimeHours'], message: 'Overtime needs a day that was worked' }),
      )
      .min(1)
      .max(500)
      .refine((rows) => new Set(rows.map((r) => r.employeeId)).size === rows.length, 'An employee is listed twice'),
  })
  .strict();
export type SaveAttendanceInput = z.input<typeof saveAttendanceSchema>;

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/** An employee as other lists show them. */
export interface EmployeeBrief {
  id: string;
  number: string;
  name: string;
  /** Short-lived signed link. */
  photoUrl: string | null;
  propertyId: string;
  departmentName: string;
  designationName: string;
}

export interface EmployeeListItem extends EmployeeBrief {
  phone: string;
  email: string;
  nationality: string;
  employmentType: EmploymentType;
  joiningDate: DateString;
  leavingDate: DateString | '';
  status: EmployeeStatus;
  /** On approved leave today. */
  onLeave: LeaveType | null;
}

/** Someone who can sign in to the organization, to link with an employee. */
export interface EmployeeAccount {
  userId: string;
  name: string;
  email: string;
  /** Already linked to an employee. */
  linked: boolean;
}

export interface EmployeeRecord extends EmployeeListItem {
  /** The account this person signs in with. It decides what is "their own" leave. */
  account: { userId: string; name: string; email: string } | null;
  firstName: string;
  lastName: string;
  departmentId: string;
  designationId: string | null;
  dateOfBirth: DateString | '';
  address: string;
  emergencyName: string;
  emergencyPhone: string;
  leaveOpening: { date: DateString; days: number } | null;
  /** Null without `employees.manage`. */
  notes: string | null;
  /** Null without `payroll.view`. */
  pay: EmployeePay | null;
  /** What the caller may do with this employee. */
  access: { manage: boolean; documents: boolean };
}

export interface EmployeeDocumentRecord {
  id: string;
  type: EmployeeDocumentType;
  number: string;
  issueDate: DateString | '';
  expiryDate: DateString | '';
  files: { id: string; name: string; mimeType: string; size: number }[];
  updatedAt: string;
}
export interface ExpiringDocument {
  id: string;
  type: EmployeeDocumentType;
  number: string;
  expiryDate: DateString;
  /** Negative: expired this many days ago. */
  daysLeft: number;
  employee: EmployeeBrief;
}

export interface DepartmentRecord {
  id: string;
  name: string;
  active: boolean;
  designations: { id: string; name: string; active: boolean }[];
  /** Employees in it, people who left included. */
  employees: number;
}

export interface LeaveRulesRecord extends LeaveRules {
  /** Who confirmed them; null while they are marked "verify with HR". */
  verified: { by: string; at: string } | null;
}

export interface LeaveRecord {
  id: string;
  employee: EmployeeBrief;
  type: LeaveType;
  from: DateString;
  to: DateString;
  days: number;
  reason: string;
  status: LeaveStatus;
  submittedBy: string;
  submittedAt: string;
  decidedBy: string;
  decidedAt: string | null;
  /** Why it was rejected or cancelled. */
  decisionReason: string;
  /** Whether the caller may approve it: nobody approves their own leave, except the owner. */
  approvable: boolean;
  /** Annual leave that is waiting: what the employee has left before it. */
  available: number | null;
}

export interface AttendanceRow {
  employee: EmployeeBrief;
  /** Null: not marked yet. */
  status: AttendanceStatus | null;
  overtimeHours: number;
  /** The approved leave that covers the day. It decides the status, whatever was marked before. */
  leave: { type: LeaveType; from: DateString; to: DateString } | null;
}
export interface AttendanceSheet {
  date: DateString;
  /** The last day that can be marked: today at the property. */
  latest: DateString;
  rows: AttendanceRow[];
}
export interface AttendanceDay {
  date: DateString;
  status: AttendanceStatus | null;
  leaveType: LeaveType | null;
  overtimeHours: number;
  /** Not employed on this day. */
  outside: boolean;
}
export interface AttendanceMonth {
  month: string;
  days: AttendanceDay[];
  totals: Record<AttendanceStatus, number> & { overtimeHours: number };
}

/** The days of a `YYYY-MM` month. */
export const daysOfMonth = (month: string): DateString[] => {
  const out: DateString[] = [];
  for (let d = `${month}-01`; monthOf(d) === month; d = addDays(d, 1)) out.push(d);
  return out;
};
