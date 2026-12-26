import { z } from 'zod';

/** ISO 3166-1 alpha-2 codes. The web shows names with `Intl.DisplayNames`, so nothing here is translated. */
export const COUNTRY_CODES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');

export const GUEST_TITLES = ['mr', 'mrs', 'ms', 'miss', 'dr', 'sheikh', 'sheikha'] as const;
export const ID_TYPES = ['emirates_id', 'passport', 'other'] as const;
export type IdType = (typeof ID_TYPES)[number];
export const ID_SIDES = ['front', 'back'] as const;
export type IdSide = (typeof ID_SIDES)[number];
export const MAX_GUEST_TAGS = 12;
export const DEFAULT_PHONE_PREFIX = '+971';

/**
 * Turns what a person typed into E.164 (`+971501234567`), or returns null when it cannot be a phone number.
 * `050 123 4567` and `501234567` are read as UAE numbers; `00` and `+` mean the country code is given.
 */
export function normalizePhone(input: string, prefix: string = DEFAULT_PHONE_PREFIX): string | null {
  const raw = input.trim();
  if (raw === '') return null;
  let digits = raw.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = '+' + digits.slice(1).replace(/\+/g, '');
  else if (digits.startsWith('00')) digits = '+' + digits.slice(2);
  else if (digits.startsWith('0')) digits = prefix + digits.slice(1);
  else if (digits.startsWith(prefix.slice(1)) && digits.length >= 11) digits = '+' + digits;
  else digits = prefix + digits;
  return /^\+[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

/** Id numbers compare without spaces, dashes or case: `784-1990-1234567-1` equals `784199012345671`. */
export const normalizeIdNumber = (value: string): string => value.replace(/[^0-9a-z]/gi, '').toUpperCase();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const optionalDate = z.union([isoDate, z.literal('')]);
const text = (max: number) => z.string().trim().max(max);

/** An optional phone number, stored as E.164. */
export const phoneField = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (v === '') return '';
    const e164 = normalizePhone(v);
    if (!e164) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid phone number' });
      return z.NEVER;
    }
    return e164;
  });

export const guestFieldsSchema = z.object({
  title: z.union([z.enum(GUEST_TITLES), z.literal('')]),
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  nationality: z.union([z.enum(COUNTRY_CODES as [string, ...string[]]), z.literal('')]),
  idType: z.union([z.enum(ID_TYPES), z.literal('')]),
  idNumber: text(40),
  idExpiry: optionalDate,
  dateOfBirth: optionalDate,
  phone: phoneField,
  email: z.union([z.literal(''), z.string().trim().toLowerCase().email().max(160)]),
  address: text(300),
  company: text(120),
  vip: z.boolean(),
  tags: z.array(z.string().trim().min(1).max(30)).max(MAX_GUEST_TAGS),
  preferences: text(1000),
  notes: text(2000),
  marketingConsent: z.boolean(),
});
export type GuestFields = z.infer<typeof guestFieldsSchema>;
export type GuestFieldsInput = z.input<typeof guestFieldsSchema>;

export const createGuestSchema = guestFieldsSchema.partial({
  title: true,
  nationality: true,
  idType: true,
  idNumber: true,
  idExpiry: true,
  dateOfBirth: true,
  phone: true,
  email: true,
  address: true,
  company: true,
  vip: true,
  tags: true,
  preferences: true,
  notes: true,
  marketingConsent: true,
});
export const updateGuestSchema = guestFieldsSchema.partial();

export const blacklistSchema = z.object({ reason: z.string().trim().min(3).max(500) });

/** Fields that can differ between two guest records and so need a choice when merging. */
export const MERGE_FIELDS = ['title', 'firstName', 'lastName', 'nationality', 'idType', 'idNumber', 'idExpiry', 'dateOfBirth', 'phone', 'email', 'address', 'company'] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];

export const mergeGuestsSchema = z.object({
  primaryId: z.string().regex(/^[0-9a-f]{24}$/),
  duplicateIds: z.array(z.string().regex(/^[0-9a-f]{24}$/)).min(1).max(5),
  /** For each field, the guest whose value to keep. Fields left out keep the primary's value (or the first non-empty one). */
  choices: z.partialRecord(z.enum(MERGE_FIELDS), z.string().regex(/^[0-9a-f]{24}$/)).default({}),
});
export type MergeGuestsInput = z.input<typeof mergeGuestsSchema>;

export interface GuestDocumentRecord {
  id: string;
  side: IdSide;
  mimeType: string;
  size: number;
  uploadedAt: string;
}

export interface GuestRecord extends Omit<GuestFields, 'idNumber'> {
  id: string;
  /** Masked (`•••• 4567`) for people without the ID-document permission. */
  idNumber: string;
  idNumberMasked: boolean;
  blacklisted: boolean;
  blacklistReason: string;
  blacklistedAt: string | null;
  /** Placeholders until bookings exist: filled in by the booking module. */
  stayCount: number;
  totalSpend: number;
  documents: GuestDocumentRecord[];
  createdAt: string;
  updatedAt: string;
}

export type DuplicateReason = 'idNumber' | 'phone' | 'email';
export interface DuplicateGroup {
  reason: DuplicateReason;
  /** The shared value, masked for ID numbers. */
  value: string;
  guests: GuestRecord[];
}
