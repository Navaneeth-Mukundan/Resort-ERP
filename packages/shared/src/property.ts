import { z } from 'zod';

export const PROPERTY_TYPES = ['resort', 'villa_compound', 'hotel'] as const;
export const PROPERTY_STATUSES = ['draft', 'active', 'archived'] as const;
export const EMIRATES = ['abu_dhabi', 'dubai', 'sharjah', 'ajman', 'umm_al_quwain', 'ras_al_khaimah', 'fujairah'] as const;
export const UNIT_CATEGORIES = ['room', 'suite', 'villa', 'apartment'] as const;
export const UNIT_STATUSES = ['vacant_clean', 'vacant_dirty', 'occupied', 'out_of_order'] as const;

/** Wizard steps in order. The saved step lets an owner leave and resume. */
export const SETUP_STEPS = ['details', 'photos', 'hours', 'taxes', 'types', 'units', 'staff'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm');
const optionalText = (max: number) => z.string().trim().max(max);

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and dashes')
  .min(2)
  .max(40);

export const createPropertySchema = z.object({
  name: z.string().trim().min(2).max(100),
  type: z.enum(PROPERTY_TYPES).default('resort'),
});

export const updatePropertySchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    slug: slugSchema,
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,5}$/, '2 to 5 letters or numbers'),
    type: z.enum(PROPERTY_TYPES),
    status: z.enum(['active', 'archived']),
    setupStep: z.enum(SETUP_STEPS),
    address: z.object({
      line1: optionalText(200),
      line2: optionalText(200),
      city: optionalText(100),
      emirate: z.enum(EMIRATES),
    }).partial(),
    /** Short place name shown on cards and in the switcher, e.g. "Saadiyat Island, Abu Dhabi". */
    location: optionalText(120),
    geo: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullable(),
    contact: z.object({
      phone: optionalText(30),
      email: z.union([z.literal(''), z.string().trim().toLowerCase().email().max(254)]),
      website: z.union([z.literal(''), z.string().trim().url().max(200)]),
    }).partial(),
    checkInTime: time,
    checkOutTime: time,
    /** Placeholder until tax configuration (rates, fees) is built with the accountant. */
    taxProfile: z.object({
      vatRegistered: z.boolean(),
      trn: z.union([z.literal(''), z.string().regex(/^\d{15}$/, 'A UAE TRN has 15 digits')]),
      notes: optionalText(500),
    }).partial(),
    invoiceSettings: z.object({
      legalName: optionalText(150),
      prefix: z.union([z.literal(''), z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,10}$/)]),
      footerNote: optionalText(500),
      paymentTermsDays: z.number().int().min(0).max(120),
    }).partial(),
  })
  .partial();
export type UpdatePropertyInput = z.input<typeof updatePropertySchema>;

export const unitTypeSchema = z.object({
  name: z.string().trim().min(1).max(80),
  category: z.enum(UNIT_CATEGORIES),
  defaultOccupancy: z.number().int().min(1).max(20),
  /** Integer fils per night (display only until rate plans arrive in step 7). */
  baseRate: z.number().int().min(0).max(100_000_000),
  description: optionalText(500).default(''),
});
export const updateUnitTypeSchema = unitTypeSchema.partial();

export const createUnitsSchema = z.object({
  unitTypeId: z.string().regex(/^[0-9a-f]{24}$/),
  names: z.array(z.string().trim().min(1).max(60)).min(1).max(500),
});
export const updateUnitSchema = z
  .object({ name: z.string().trim().min(1).max(60), unitTypeId: z.string().regex(/^[0-9a-f]{24}$/) })
  .partial();

export const updateOrganizationSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    legalName: optionalText(150),
    trn: z.union([z.literal(''), z.string().regex(/^\d{15}$/, 'A UAE TRN has 15 digits')]),
    address: optionalText(300),
  })
  .partial();

export interface PropertyPhoto {
  id: string;
  url: string;
  isCover: boolean;
}

export interface PropertyRecord {
  id: string;
  slug: string;
  code: string;
  name: string;
  type: (typeof PROPERTY_TYPES)[number];
  status: (typeof PROPERTY_STATUSES)[number];
  setupStep: SetupStep;
  address: { line1: string; line2: string; city: string; emirate: (typeof EMIRATES)[number] };
  location: string;
  geo: { lat: number; lng: number } | null;
  contact: { phone: string; email: string; website: string };
  checkInTime: string;
  checkOutTime: string;
  timezone: string;
  currency: string;
  taxProfile: { vatRegistered: boolean; trn: string; notes: string };
  invoiceSettings: { legalName: string; prefix: string; footerNote: string; paymentTermsDays: number };
  photos: PropertyPhoto[];
  coverUrl: string | null;
  unitTypeCount: number;
  unitCount: number;
}

export interface UnitTypeRecord {
  id: string;
  propertyId: string;
  name: string;
  category: (typeof UNIT_CATEGORIES)[number];
  defaultOccupancy: number;
  baseRate: number;
  description: string;
  unitCount: number;
}

export interface UnitRecord {
  id: string;
  propertyId: string;
  unitTypeId: string;
  name: string;
  status: (typeof UNIT_STATUSES)[number];
}

/** Today's numbers for one property. Money is null when the caller may not see financials. */
export interface PropertyStats {
  propertyId: string;
  units: number;
  occupiedUnits: number;
  /** 0 to 1. */
  occupancyRate: number;
  arrivalsToday: number;
  departuresToday: number;
  inHouse: number;
  revenueMonth: number | null;
  outstanding: number | null;
  /** False until at least one booking exists for the property: the UI then shows an empty state, not zeros. */
  hasBookings: boolean;
}

export interface OverviewRow {
  propertyId: string;
  name: string;
  revenue: number;
  expenses: number;
  profit: number;
  occupancyRate: number;
  adr: number;
  revpar: number;
}

export interface OverviewResult {
  period: { from: string; to: string };
  hasData: boolean;
  totals: Omit<OverviewRow, 'propertyId' | 'name'>;
  properties: OverviewRow[];
}

export interface OrganizationRecord {
  id: string;
  name: string;
  legalName: string;
  trn: string;
  address: string;
  currency: string;
  timezone: string;
}
