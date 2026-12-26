import { z } from 'zod';
import type { Permission } from './permissions';
import { MAX_IMPORT_ROWS } from './units';

export const IMPORT_KINDS = ['guests', 'employees', 'bookings', 'expenses'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

/** All of them are needed: an import must not do what the person could not do one by one. */
export const IMPORT_PERMISSIONS: Record<ImportKind, readonly Permission[]> = {
  guests: ['guests.manage'],
  employees: ['employees.manage'],
  bookings: ['settings.manage', 'bookings.create', 'payments.record'],
  expenses: ['expenses.approve'],
};
/** The kinds that can create the categories or departments a file names. */
export const IMPORT_CREATES: readonly ImportKind[] = ['employees', 'expenses'];

export interface ImportColumn {
  key: string;
  /** Header in the template. */
  header: string;
  required?: true;
  /** Other headers that mean the same, in lower case. */
  aliases?: readonly string[];
}
const EMAIL = { key: 'email', header: 'Email', aliases: ['e mail', 'email address', 'mail'] };
const PHONE = { key: 'phone', header: 'Phone', aliases: ['mobile', 'phone number', 'mobile number', 'telephone', 'contact'] };
const NATIONALITY = { key: 'nationality', header: 'Nationality', aliases: ['country', 'citizenship'] };
const NOTES = { key: 'notes', header: 'Notes', aliases: ['note', 'remarks', 'comments', 'description'] };

export const IMPORT_COLUMNS: Record<ImportKind, readonly ImportColumn[]> = {
  guests: [
    { key: 'firstName', header: 'First name', required: true, aliases: ['name', 'guest', 'guest name', 'full name', 'given name'] },
    { key: 'lastName', header: 'Last name', aliases: ['surname', 'family name'] },
    { key: 'title', header: 'Title', aliases: ['salutation'] },
    EMAIL,
    PHONE,
    NATIONALITY,
    { key: 'idType', header: 'ID type', aliases: ['document type'] },
    { key: 'idNumber', header: 'ID number', aliases: ['passport', 'passport number', 'passport no', 'emirates id', 'id no', 'document number'] },
    { key: 'idExpiry', header: 'ID expiry', aliases: ['passport expiry', 'expiry', 'expiry date'] },
    { key: 'dateOfBirth', header: 'Date of birth', aliases: ['dob', 'birthday', 'birth date'] },
    { key: 'address', header: 'Address' },
    { key: 'company', header: 'Company', aliases: ['organisation', 'organization'] },
    { key: 'vip', header: 'VIP' },
    { key: 'tags', header: 'Tags', aliases: ['labels'] },
    NOTES,
  ],
  employees: [
    { key: 'number', header: 'Employee number', aliases: ['number', 'staff number', 'employee id', 'staff id', 'code', 'employee code'] },
    { key: 'firstName', header: 'First name', required: true, aliases: ['name', 'employee', 'employee name', 'full name', 'given name'] },
    { key: 'lastName', header: 'Last name', aliases: ['surname', 'family name'] },
    { key: 'department', header: 'Department', required: true, aliases: ['dept'] },
    { key: 'designation', header: 'Designation', aliases: ['job title', 'position', 'title', 'role'] },
    { key: 'joiningDate', header: 'Joining date', required: true, aliases: ['date of joining', 'join date', 'start date', 'doj'] },
    { key: 'employmentType', header: 'Employment type', aliases: ['contract type', 'type'] },
    { key: 'status', header: 'Status' },
    { key: 'leavingDate', header: 'Leaving date', aliases: ['last working day', 'end date'] },
    EMAIL,
    PHONE,
    NATIONALITY,
    { key: 'dateOfBirth', header: 'Date of birth', aliases: ['dob', 'birthday', 'birth date'] },
    { key: 'address', header: 'Address' },
    { key: 'emergencyName', header: 'Emergency contact', aliases: ['emergency contact name'] },
    { key: 'emergencyPhone', header: 'Emergency phone', aliases: ['emergency contact phone', 'emergency number'] },
    { key: 'basic', header: 'Basic salary', aliases: ['basic', 'salary', 'basic pay'] },
    { key: 'housing', header: 'Housing allowance', aliases: ['housing'] },
    { key: 'transport', header: 'Transport allowance', aliases: ['transport'] },
    { key: 'other', header: 'Other allowances', aliases: ['other', 'other allowance'] },
    { key: 'iban', header: 'IBAN', aliases: ['bank account'] },
    NOTES,
  ],
  bookings: [
    { key: 'reference', header: 'Reference', aliases: ['booking number', 'booking no', 'confirmation number', 'confirmation no', 'booking id', 'reservation number'] },
    { key: 'guest', header: 'Guest name', required: true, aliases: ['guest', 'name', 'customer', 'customer name'] },
    EMAIL,
    PHONE,
    NATIONALITY,
    { key: 'arrival', header: 'Arrival', required: true, aliases: ['check in', 'checkin', 'arrival date', 'check in date', 'from'] },
    { key: 'departure', header: 'Departure', required: true, aliases: ['check out', 'checkout', 'departure date', 'check out date', 'to'] },
    { key: 'unit', header: 'Unit', required: true, aliases: ['room', 'villa', 'unit name', 'room number', 'unit number'] },
    { key: 'adults', header: 'Adults', aliases: ['guests', 'pax'] },
    { key: 'children', header: 'Children', aliases: ['kids'] },
    { key: 'source', header: 'Source', aliases: ['channel', 'booking source'] },
    { key: 'total', header: 'Total', required: true, aliases: ['total amount', 'amount', 'total price', 'price'] },
    { key: 'paid', header: 'Paid', required: true, aliases: ['amount paid', 'paid amount', 'received'] },
    { key: 'method', header: 'Payment method', aliases: ['method', 'paid by', 'payment type'] },
    { key: 'status', header: 'Status', aliases: ['booking status'] },
    NOTES,
  ],
  expenses: [
    { key: 'date', header: 'Date', required: true, aliases: ['expense date', 'invoice date', 'bill date'] },
    { key: 'category', header: 'Category', required: true, aliases: ['expense category', 'type', 'account'] },
    { key: 'amount', header: 'Amount', required: true, aliases: ['total', 'total amount', 'amount incl vat', 'gross'] },
    { key: 'vat', header: 'VAT', aliases: ['tax', 'vat amount'] },
    { key: 'vatRecoverable', header: 'VAT recoverable', aliases: ['recoverable', 'claim vat'] },
    { key: 'vendor', header: 'Vendor', aliases: ['supplier', 'payee', 'paid to'] },
    { key: 'method', header: 'Payment method', aliases: ['method', 'paid by', 'payment type'] },
    { key: 'paidOn', header: 'Paid on', aliases: ['payment date', 'paid date', 'date paid'] },
    NOTES,
  ],
};

const plain = (h: string) => h.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Matches header text to columns, so that the mapping step starts filled in. */
export function suggestColumns(kind: ImportKind, headers: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  const taken = new Set<number>();
  // The exact header first, so that "Title" of an employee file is not taken by a looser match.
  for (const exact of [true, false]) {
    for (const c of IMPORT_COLUMNS[kind]) {
      if (c.key in out) continue;
      const i = headers.findIndex((h, n) => !taken.has(n) && (plain(h) === plain(c.header) || (!exact && (c.aliases ?? []).includes(plain(h)))));
      if (i < 0) continue;
      out[c.key] = i;
      taken.add(i);
    }
  }
  return out;
}

export const runImportSchema = z
  .object({
    mapping: z.record(z.string().max(40), z.number().int().min(0).max(200)),
    rows: z.array(z.array(z.string().max(2000)).max(200)).min(1).max(MAX_IMPORT_ROWS),
    dryRun: z.boolean(),
    /** Create the departments or expense categories the file names. */
    createMissing: z.boolean().default(false),
    /** Import the valid rows even when others have errors. */
    skipInvalid: z.boolean().default(false),
  })
  .strict();
export type RunImportInput = z.input<typeof runImportSchema>;

export interface ImportOutcomeRow {
  /** 1-based row of the data, without the header. */
  row: number;
  ok: boolean;
  errors: string[];
  /** What the row is about, and one detail to recognise it. */
  name: string;
  detail: string;
}
export interface ImportOutcome {
  dryRun: boolean;
  total: number;
  valid: number;
  invalid: number;
  imported: number;
  /** Names of what is or was created along the way. */
  created: string[];
  rows: ImportOutcomeRow[];
}
export interface ImportSheet {
  headers: string[];
  rows: string[][];
  suggested: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Reading cells
// ---------------------------------------------------------------------------

/** `2025-03-15`, `15/03/2025`, `15.3.2025` or `15 Mar 2025`: the day comes first, as it is written in the UAE. Null when it is no day. */
export function readDay(text: string): string | null {
  const s = text.trim();
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  const numbers = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  const words = /^(\d{1,2})[ -]([a-z]{3})[a-z]*[ ,-]*(\d{4})$/i.exec(s);
  const parts = iso ? [iso[1], iso[2], iso[3]] : numbers ? [numbers[3], numbers[2], numbers[1]] : words ? [words[3], String(MONTHS.indexOf(words[2]!.toLowerCase()) + 1), words[1]] : null;
  if (!parts) return null;
  const [y, m, d] = parts.map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
}

/** `1,250.50` or `AED 1250.5` as fils. Null when it is not an amount of money. */
export function readMoney(text: string): number | null {
  const s = text.replace(/aed|dhs?\.?|د\.إ/gi, '').replace(/[,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/** Matches a word of a file to one of a list: `Booking.com` is `booking_com`, `Walk-in` is `walk_in`. */
export const readChoice = <T extends string>(text: string, choices: readonly T[]): T | null => {
  const key = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return choices.find((c) => key(c) === key(text)) ?? null;
};

/** One column with the whole name: the last word is the family name. */
export function splitName(first: string, last: string): { firstName: string; lastName: string } {
  const words = first.trim().split(/\s+/);
  return last.trim() || words.length < 2 ? { firstName: first.trim(), lastName: last.trim() } : { firstName: words.slice(0, -1).join(' '), lastName: words.at(-1)! };
}
