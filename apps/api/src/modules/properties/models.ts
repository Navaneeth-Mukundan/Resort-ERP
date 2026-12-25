import mongoose, { Schema } from 'mongoose';
import { UNIT_CATEGORIES, UNIT_STATUSES } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

/**
 * Units and unit types belong to one property (`propertyId` is stamped and checked by the tenancy plugin).
 * The Property model itself lives with the identity models because sessions need it.
 */
export interface UnitTypeDoc {
  orgId?: mongoose.Types.ObjectId;
  propertyId?: mongoose.Types.ObjectId;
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
  orgId?: mongoose.Types.ObjectId;
  propertyId?: mongoose.Types.ObjectId;
  unitTypeId: mongoose.Types.ObjectId;
  name: string;
  status: (typeof UNIT_STATUSES)[number];
}

const unitSchema = new Schema<UnitDoc>({
  unitTypeId: { type: Schema.Types.ObjectId, required: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  status: { type: String, enum: UNIT_STATUSES, default: 'vacant_clean' },
});
unitSchema.plugin(tenancyPlugin, { property: 'required', softDelete: true });
unitSchema.index({ orgId: 1, propertyId: 1, name: 1 });
export const Unit = mongoose.model<UnitDoc>('Unit', unitSchema);
