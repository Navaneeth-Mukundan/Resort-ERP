import mongoose, { Schema } from 'mongoose';
import { ROLES } from '@resort/shared';
import type { Role } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

/** Global collections (not tenant-scoped): who can sign in, and which organizations exist. */
const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    status: { type: String, enum: ['active', 'disabled'], default: 'active', required: true },
  },
  { timestamps: true },
);
export const User = mongoose.model('User', userSchema);

const organizationSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  },
  { timestamps: true },
);
export const Organization = mongoose.model('Organization', organizationSchema);

export interface MembershipDoc {
  orgId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  /** `null` = the role applies to every property of the organization. */
  propertyId: mongoose.Types.ObjectId | null;
  role: Role;
}

/** One role for one user, in one organization, optionally limited to one property. */
const membershipSchema = new Schema<MembershipDoc>({
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  propertyId: { type: Schema.Types.ObjectId, default: null },
  role: { type: String, enum: ROLES, required: true },
});
membershipSchema.plugin(tenancyPlugin);
membershipSchema.index({ orgId: 1, userId: 1, propertyId: 1, role: 1 }, { unique: true });
export const Membership = mongoose.model<MembershipDoc>('Membership', membershipSchema);
