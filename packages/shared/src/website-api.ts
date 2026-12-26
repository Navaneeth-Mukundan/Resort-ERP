import { z } from 'zod';
import type { BookingStatus } from './bookings';
import type { Fils } from './money';
import type { CancellationTerms } from './pricing';
import { daysBetween } from './rates';
import type { DateString } from './rates';
import type { MealPlan } from './units';

/** Settings, Integrations: the keys, the webhooks, and the contract of the public website booking API. */

export const API_SCOPES = ['availability.read', 'bookings.create', 'bookings.cancel'] as const;
export type ApiScope = (typeof API_SCOPES)[number];
/** Calls per minute and key. */
export const API_RATE_LIMIT = 120;

export const createApiKeySchema = z.object({ name: z.string().trim().min(2).max(60), scopes: z.array(z.enum(API_SCOPES)).min(1).max(API_SCOPES.length) }).strict();
export type CreateApiKeyInput = z.input<typeof createApiKeySchema>;
export interface ApiKeyRecord {
  id: string;
  name: string;
  /** The start of the key, to recognise it. The rest is never stored. */
  prefix: string;
  scopes: ApiScope[];
  createdAt: string;
  createdBy: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}
export interface ApiCallRecord {
  id: string;
  keyName: string;
  method: string;
  path: string;
  status: number;
  ms: number;
  at: string;
}

export const WEBHOOK_EVENTS = ['booking.created', 'booking.cancelled'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
export const webhookSchema = z.object({ url: z.string().trim().url().max(500), events: z.array(z.enum(WEBHOOK_EVENTS)).min(1), active: z.boolean().default(true) }).strict();
export type WebhookInput = z.input<typeof webhookSchema>;
export interface WebhookRecord {
  id: string;
  url: string;
  events: WebhookEvent[];
  active: boolean;
  createdAt: string;
}
export const DELIVERY_STATUSES = ['pending', 'delivered', 'failed'] as const;
export interface WebhookDeliveryRecord {
  id: string;
  webhookId: string;
  url: string;
  event: WebhookEvent;
  /** The booking it is about. */
  reference: string;
  status: (typeof DELIVERY_STATUSES)[number];
  attempts: number;
  /** HTTP status of the last answer; null when there was none. */
  responseStatus: number | null;
  error: string;
  nextAttemptAt: string | null;
  createdAt: string;
}
/** Minutes to wait after each failed attempt. After the last one a delivery is given up. */
export const WEBHOOK_RETRY_MINUTES = [1, 5, 30, 120, 360, 720] as const;

// ---------------------------------------------------------------------------
// Public contract. Amounts are integers in fils (AED 1 = 100 fils) and include taxes and fees.
// ---------------------------------------------------------------------------

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'This is not a day');
const id = z.string().regex(/^[0-9a-f]{24}$/);
const guests = { adults: z.coerce.number().int().min(1).max(20), children: z.coerce.number().int().min(0).max(20).default(0) };
const inOrder = (from: DateString, to: DateString, path: string, ctx: z.RefinementCtx) => {
  const nights = daysBetween(from, to);
  if (nights < 1) ctx.addIssue({ code: 'custom', path: [path], message: 'The departure must be after the arrival' });
  if (nights > 90) ctx.addIssue({ code: 'custom', path: [path], message: 'A stay booked online has at most 90 nights' });
};

export const publicAvailabilitySchema = z.object({ from: day, to: day, ...guests }).strict().superRefine((v, ctx) => inOrder(v.from, v.to, 'to', ctx));

export const publicBookingSchema = z
  .object({
    arrival: day,
    departure: day,
    units: z.array(z.object({ unitTypeId: id, ratePlanId: id.nullable().default(null), adults: guests.adults, children: guests.children }).strict()).min(1).max(5),
    guest: z
      .object({
        firstName: z.string().trim().min(1).max(60),
        lastName: z.string().trim().min(1).max(60),
        email: z.string().trim().toLowerCase().email().max(160),
        phone: z.string().trim().min(6).max(30),
        nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).optional(),
      })
      .strict(),
    specialRequests: z.string().trim().max(2000).default(''),
    /** The total the guest saw. The booking is refused when the price has changed since. */
    expectedTotal: z.number().int().min(0).optional(),
  })
  .strict()
  .superRefine((v, ctx) => inOrder(v.arrival, v.departure, 'departure', ctx));
export type PublicBookingInput = z.input<typeof publicBookingSchema>;

export const publicCancelSchema = z.object({ reason: z.string().trim().max(300).default('') }).strict();

export interface PublicAvailability {
  property: { name: string; currency: string; checkInTime: string; checkOutTime: string; policies: Record<string, string> };
  from: DateString;
  to: DateString;
  nights: number;
  unitTypes: {
    id: string;
    name: string;
    description: string;
    category: string;
    /** How many can still be booked for these nights and guests. */
    available: number;
    plans: {
      ratePlanId: string | null;
      name: string;
      mealPlan: MealPlan;
      minStay: number;
      cancellation: CancellationTerms;
      /** For the whole stay in one unit, before added taxes and fees. */
      net: Fils;
      taxes: Fils;
      total: Fils;
    }[];
  }[];
}
export interface PublicBooking {
  reference: string;
  status: BookingStatus;
  arrival: DateString;
  departure: DateString;
  nights: number;
  units: { unitType: string; ratePlan: string; adults: number; children: number }[];
  currency: string;
  total: Fils;
  /** Set once it is cancelled. */
  cancellation: { fee: Fils; refundDue: Fils } | null;
}
