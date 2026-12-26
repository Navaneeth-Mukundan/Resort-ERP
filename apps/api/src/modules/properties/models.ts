import mongoose, { Schema } from 'mongoose';
import { CANCELLATION_POLICIES, IMPORT_KINDS, MEAL_PLANS, UNIT_CATEGORIES, UNIT_FEATURES, UNIT_STATUSES } from '@resort/shared';
import type { ImportKind, RatePlanFields, UnitFeature } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

type Id = mongoose.Types.ObjectId;

/**
 * Units, unit types, blocks, rate plans and daily prices belong to one property (`propertyId` is stamped
 * and checked by the tenancy plugin). The Property model itself lives with the identity models because
 * sessions need it. Calendar days are stored as `YYYY-MM-DD` strings.
 */
export interface UnitTypeDoc {
  orgId?: Id;
  propertyId?: Id;
  name: string;
  category: (typeof UNIT_CATEGORIES)[number];
  defaultOccupancy: number;
  baseRate: number;
  description: string;
}

const unitTypeSchema = new Schema<UnitTypeDoc>({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  category: { type: String, enum: UNIT_CATEGORIES, required: true },
  defaultOccupancy: { type: Number, required: true, min: 1, default: 2 },
  baseRate: { type: Number, required: true, min: 0, default: 0 },
  description: { type: String, default: '', maxlength: 500 },
});
unitTypeSchema.plugin(tenancyPlugin, { property: 'required', softDelete: true });
unitTypeSchema.index({ orgId: 1, propertyId: 1, name: 1 });
export const UnitType = mongoose.model<UnitTypeDoc>('UnitType', unitTypeSchema);

export interface UnitDoc {
  orgId?: Id;
  propertyId?: Id;
  unitTypeId: Id;
  name: string;
  category: (typeof UNIT_CATEGORIES)[number];
  bedrooms: number;
  bathrooms: number;
  maxAdults: number;
  maxChildren: number;
  beds: string;
  floor: string;
  sizeM2: number | null;
  features: UnitFeature[];
  photoIds: Id[];
  notes: string;
  active: boolean;
  status: (typeof UNIT_STATUSES)[number];
}

const unitSchema = new Schema<UnitDoc>({
  unitTypeId: { type: Schema.Types.ObjectId, required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  category: { type: String, enum: UNIT_CATEGORIES, default: 'room' },
  bedrooms: { type: Number, default: 1, min: 0 },
  bathrooms: { type: Number, default: 1, min: 0 },
  maxAdults: { type: Number, default: 2, min: 1 },
  maxChildren: { type: Number, default: 0, min: 0 },
  beds: { type: String, default: '', trim: true, maxlength: 120 },
  floor: { type: String, default: '', trim: true, maxlength: 40 },
  sizeM2: { type: Number, default: null },
  features: { type: [String], enum: UNIT_FEATURES, default: [] },
  photoIds: { type: [Schema.Types.ObjectId], default: [] },
  notes: { type: String, default: '', maxlength: 1000 },
  active: { type: Boolean, default: true },
  status: { type: String, enum: UNIT_STATUSES, default: 'vacant_clean' },
});
unitSchema.plugin(tenancyPlugin, { property: 'required', softDelete: true });
unitSchema.index({ orgId: 1, propertyId: 1, name: 1 });
unitSchema.index({ orgId: 1, propertyId: 1, category: 1, status: 1 });
export const Unit = mongoose.model<UnitDoc>('Unit', unitSchema);

export interface UnitBlockDoc {
  orgId?: Id;
  propertyId?: Id;
  unitId: Id;
  from: string;
  to: string;
  reason: string;
}

/** Out of order: the unit cannot be sold from `from` to `to`, inclusive. */
const unitBlockSchema = new Schema<UnitBlockDoc>({
  unitId: { type: Schema.Types.ObjectId, required: true },
  from: { type: String, required: true },
  to: { type: String, required: true },
  reason: { type: String, required: true, trim: true, maxlength: 200 },
});
unitBlockSchema.plugin(tenancyPlugin, { property: 'required' });
unitBlockSchema.index({ orgId: 1, propertyId: 1, unitId: 1, from: 1, to: 1 });
export const UnitBlock = mongoose.model<UnitBlockDoc>('UnitBlock', unitBlockSchema);

export interface RatePlanDoc extends Omit<RatePlanFields, 'unitTypeId'> {
  orgId?: Id;
  propertyId?: Id;
  unitTypeId: Id;
}

const ratePlanSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    unitTypeId: { type: Schema.Types.ObjectId, required: true, index: true },
    baseRate: { type: Number, required: true, min: 0 },
    weekendRate: { type: Number, default: null, min: 0 },
    weekendDays: { type: [Number], default: [5, 6] },
    seasonalOverrides: {
      type: [
        new Schema(
          {
            name: { type: String, required: true },
            from: { type: String, required: true },
            to: { type: String, required: true },
            rate: { type: Number, required: true, min: 0 },
            weekendRate: { type: Number, default: null },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    minStay: { type: Number, default: 1, min: 1 },
    maxStay: { type: Number, default: null },
    extraAdult: { type: Number, default: 0, min: 0 },
    extraChild: { type: Number, default: 0, min: 0 },
    mealPlan: { type: String, enum: MEAL_PLANS, default: 'room_only' },
    cancellation: {
      policy: { type: String, enum: CANCELLATION_POLICIES, default: 'flexible' },
      freeUntilDays: { type: Number, default: 2 },
      penaltyNights: { type: Number, default: 1 },
    },
    active: { type: Boolean, default: true },
  },
  { minimize: false },
);
ratePlanSchema.plugin(tenancyPlugin, { property: 'required', softDelete: true });
export const RatePlan = mongoose.model<RatePlanDoc>('RatePlan', ratePlanSchema);

export interface RateOverrideDoc {
  orgId?: Id;
  propertyId?: Id;
  unitTypeId: Id;
  date: string;
  rate: number;
}

/** A price set by hand on the rate calendar for one unit type and day. It beats every rate plan. */
const rateOverrideSchema = new Schema<RateOverrideDoc>({
  unitTypeId: { type: Schema.Types.ObjectId, required: true },
  date: { type: String, required: true },
  rate: { type: Number, required: true, min: 0 },
});
rateOverrideSchema.plugin(tenancyPlugin, { property: 'required' });
rateOverrideSchema.index({ orgId: 1, propertyId: 1, unitTypeId: 1, date: 1 }, { unique: true });
export const RateOverride = mongoose.model<RateOverrideDoc>('RateOverride', rateOverrideSchema);

export interface ImportJobDoc {
  orgId?: Id;
  propertyId?: Id;
  type: 'units' | ImportKind;
  status: 'done' | 'failed';
  total: number;
  imported: number;
  invalid: number;
  errors: { row: number; messages: string[] }[];
}

/** Record of each real import, with the first rows that failed. Dry runs are not recorded. */
const importJobSchema = new Schema<ImportJobDoc>({
  type: { type: String, enum: ['units', ...IMPORT_KINDS], required: true },
  status: { type: String, enum: ['done', 'failed'], required: true },
  total: Number,
  imported: Number,
  invalid: Number,
  errors: { type: [new Schema({ row: Number, messages: [String] }, { _id: false })], default: [] },
});
importJobSchema.plugin(tenancyPlugin, { property: 'required' });
export const ImportJob = mongoose.model<ImportJobDoc>('ImportJob', importJobSchema);
