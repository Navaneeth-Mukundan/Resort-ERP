import { z } from 'zod';

export const UNIT_CATEGORIES = ['room', 'suite', 'villa', 'apartment', 'other'] as const;
export type UnitCategory = (typeof UNIT_CATEGORIES)[number];
export const UNIT_STATUSES = ['vacant_clean', 'vacant_dirty', 'occupied', 'out_of_order'] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];

/** Feature keys shown as chips. The web translates each; unknown keys are not accepted. */
export const UNIT_FEATURES = [
  'private_pool',
  'sea_view',
  'garden_view',
  'pool_view',
  'kitchen',
  'balcony',
  'terrace',
  'bathtub',
  'jacuzzi',
  'living_room',
  'workspace',
  'wifi',
  'air_conditioning',
  'smart_tv',
  'minibar',
  'coffee_machine',
  'washer',
  'bbq',
  'beach_access',
  'accessible',
] as const;
export type UnitFeature = (typeof UNIT_FEATURES)[number];

const id24 = z.string().regex(/^[0-9a-f]{24}$/);
const text = (max: number) => z.string().trim().max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const unitTypeSchema = z.object({
  name: z.string().trim().min(1).max(80),
  category: z.enum(UNIT_CATEGORIES),
  defaultOccupancy: z.number().int().min(1).max(20),
  /** Integer fils per night (the starting rate shown until a rate plan exists). */
  baseRate: z.number().int().min(0).max(100_000_000),
  description: text(500).default(''),
});
export const updateUnitTypeSchema = unitTypeSchema.partial();

export const unitFieldsSchema = z.object({
  name: z.string().trim().min(1).max(60),
  unitTypeId: id24,
  bedrooms: z.number().int().min(0).max(20),
  bathrooms: z.number().min(0).max(20).multipleOf(0.5),
  maxAdults: z.number().int().min(1).max(30),
  maxChildren: z.number().int().min(0).max(30),
  beds: text(120),
  floor: text(40),
  sizeM2: z.number().min(0).max(100_000).nullable(),
  features: z.array(z.enum(UNIT_FEATURES)).max(UNIT_FEATURES.length),
  notes: text(1000),
  active: z.boolean(),
  status: z.enum(['vacant_clean', 'vacant_dirty']),
});
export const updateUnitSchema = unitFieldsSchema.partial();

export const createUnitsSchema = z.object({
  unitTypeId: id24,
  names: z.array(z.string().trim().min(1).max(60)).min(1).max(500),
});
export const duplicateUnitSchema = z.object({ name: z.string().trim().min(1).max(60) });
export const bulkUnitsSchema = z
  .object({
    ids: z.array(id24).min(1).max(500),
    status: z.enum(['vacant_clean', 'vacant_dirty']),
    active: z.boolean(),
  })
  .partial({ status: true, active: true })
  .refine((v) => v.status !== undefined || v.active !== undefined, 'Nothing to change');

export const createBlockSchema = z
  .object({ from: isoDate, to: isoDate, reason: z.string().trim().min(1).max(200) })
  .refine((v) => v.from <= v.to, { message: 'The start must not be after the end', path: ['to'] });

export interface UnitRecord {
  id: string;
  propertyId: string;
  unitTypeId: string;
  unitTypeName: string;
  name: string;
  category: UnitCategory;
  bedrooms: number;
  bathrooms: number;
  maxAdults: number;
  maxChildren: number;
  beds: string;
  floor: string;
  sizeM2: number | null;
  features: UnitFeature[];
  notes: string;
  active: boolean;
  /** What staff set (clean or dirty), or occupied once stays exist. */
  status: UnitStatus;
  /** `out_of_order` while a block covers today, otherwise the same as `status`. */
  effectiveStatus: UnitStatus;
  currentBlock: UnitBlockRecord | null;
  photos: { id: string; url: string }[];
  coverUrl: string | null;
}

export interface UnitBlockRecord {
  id: string;
  unitId: string;
  from: string;
  to: string;
  reason: string;
}

export interface UnitTypeRecord {
  id: string;
  propertyId: string;
  name: string;
  category: UnitCategory;
  defaultOccupancy: number;
  baseRate: number;
  description: string;
  unitCount: number;
}

// ---------------------------------------------------------------------------
// Rate plans
// ---------------------------------------------------------------------------

export const MEAL_PLANS = ['room_only', 'breakfast', 'half_board', 'full_board'] as const;
export type MealPlan = (typeof MEAL_PLANS)[number];

export const CANCELLATION_POLICIES = ['flexible', 'moderate', 'strict', 'non_refundable'] as const;

const fils = z.number().int().min(0).max(100_000_000);

export const seasonalOverrideSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    from: isoDate,
    to: isoDate,
    rate: fils,
    weekendRate: fils.nullable(),
  })
  .refine((v) => v.from <= v.to, { message: 'The start must not be after the end', path: ['to'] });

export const ratePlanFieldsSchema = z.object({
  name: z.string().trim().min(1).max(80),
  unitTypeId: id24,
  baseRate: fils,
  /** Null: weekends cost the same as other nights. */
  weekendRate: fils.nullable(),
  /** Nights (0 Sunday … 6 Saturday) charged the weekend rate. Default Friday and Saturday. */
  weekendDays: z.array(z.number().int().min(0).max(6)).max(7),
  seasonalOverrides: z.array(seasonalOverrideSchema).max(40),
  minStay: z.number().int().min(1).max(365),
  maxStay: z.number().int().min(1).max(365).nullable(),
  extraAdult: fils,
  extraChild: fils,
  mealPlan: z.enum(MEAL_PLANS),
  cancellation: z.object({
    policy: z.enum(CANCELLATION_POLICIES),
    /** Free cancellation until this many days before arrival. */
    freeUntilDays: z.number().int().min(0).max(365),
    /** Nights charged when cancelled later (a no-show or late cancellation). */
    penaltyNights: z.number().int().min(0).max(30),
  }),
  active: z.boolean(),
});
export const createRatePlanSchema = ratePlanFieldsSchema.refine((v) => v.maxStay === null || v.maxStay >= v.minStay, {
  message: 'The maximum stay must not be below the minimum',
  path: ['maxStay'],
});
export const updateRatePlanSchema = ratePlanFieldsSchema.partial();

export type RatePlanFields = z.infer<typeof ratePlanFieldsSchema>;
export interface RatePlanRecord extends RatePlanFields {
  id: string;
  propertyId: string;
  unitTypeName: string;
}

export const setRatesSchema = z
  .object({
    unitTypeId: id24,
    from: isoDate,
    to: isoDate,
    /** Fils per night, or null to clear the manual price and fall back to the rate plan. */
    rate: fils.nullable(),
  })
  .refine((v) => v.from <= v.to, { message: 'The start must not be after the end', path: ['to'] });

export interface RateCalendarRow {
  unitTypeId: string;
  unitTypeName: string;
  hasPlan: boolean;
  /** One entry per day from `from`. */
  days: { date: string; rate: number; source: 'manual' | 'season' | 'weekend' | 'base' | 'type' }[];
}
export interface RateCalendarResult {
  from: string;
  to: string;
  rows: RateCalendarRow[];
}

// ---------------------------------------------------------------------------
// Excel import
// ---------------------------------------------------------------------------

export const IMPORT_FIELDS = [
  'name',
  'type',
  'bedrooms',
  'bathrooms',
  'maxAdults',
  'maxChildren',
  'beds',
  'floor',
  'sizeM2',
  'features',
  'notes',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export const IMPORT_REQUIRED: readonly ImportField[] = ['name', 'type'];
export const MAX_IMPORT_ROWS = 2000;

export const importUnitsSchema = z.object({
  /** Column index in each row for every mapped field. */
  mapping: z.partialRecord(z.enum(IMPORT_FIELDS), z.number().int().min(0).max(200)),
  rows: z.array(z.array(z.string().max(500)).max(200)).min(1).max(MAX_IMPORT_ROWS),
  dryRun: z.boolean(),
  /** Create unit types named in the file that do not exist yet (category taken from the row's type name). */
  createMissingTypes: z.boolean().default(false),
  /** Import the valid rows even when others have errors. */
  skipInvalid: z.boolean().default(false),
});

export type ImportUnitsInput = z.input<typeof importUnitsSchema>;

export interface ImportRowResult {
  /** 1-based row number in the sheet's data (header excluded). */
  row: number;
  ok: boolean;
  errors: string[];
  name: string;
  type: string;
}
export interface ImportResult {
  dryRun: boolean;
  total: number;
  valid: number;
  invalid: number;
  imported: number;
  createdTypes: string[];
  rows: ImportRowResult[];
}
export interface ParsedSheet {
  headers: string[];
  rows: string[][];
  /** Suggested column index per field, matched by header name. */
  suggested: Partial<Record<ImportField, number>>;
}

const HEADER_ALIASES: Record<ImportField, string[]> = {
  name: ['name', 'unit', 'unit name', 'unit number', 'number', 'room', 'room number', 'room no', 'unit no', 'villa no', 'no', 'villa'],
  type: ['type', 'unit type', 'room type', 'category'],
  bedrooms: ['bedrooms', 'bedroom', 'beds count', 'br'],
  bathrooms: ['bathrooms', 'bathroom', 'baths', 'bath'],
  maxAdults: ['max adults', 'adults', 'maximum adults'],
  maxChildren: ['max children', 'children', 'kids', 'maximum children'],
  beds: ['beds', 'bed', 'bed type', 'bed types'],
  floor: ['floor', 'zone', 'level', 'block', 'building'],
  sizeM2: ['size', 'size m2', 'area', 'sqm', 'm2', 'size (m2)', 'size m²'],
  features: ['features', 'amenities', 'facilities'],
  notes: ['notes', 'note', 'remarks', 'comments'],
};

/** Matches header text to fields so the mapping step starts pre-filled. */
export function suggestMapping(headers: readonly string[]): Partial<Record<ImportField, number>> {
  const out: Partial<Record<ImportField, number>> = {};
  const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9² ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const taken = new Set<number>();
  for (const field of IMPORT_FIELDS) {
    const index = headers.findIndex((h, i) => !taken.has(i) && HEADER_ALIASES[field].includes(norm(h)));
    if (index >= 0) {
      out[field] = index;
      taken.add(index);
    }
  }
  return out;
}
