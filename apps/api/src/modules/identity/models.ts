import mongoose, { Schema } from 'mongoose';
import { DENSITIES, LOCALES, ROLES, THEMES } from '@resort/shared';
import type { Role } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

/** Global collections (not tenant-scoped): who can sign in, and which organizations exist. */
export interface UserDoc {
  email: string;
  name: string;
  status: 'active' | 'disabled';
  passwordHash?: string;
  phone: string | null;
  avatarFileId: mongoose.Types.ObjectId | null;
  locale: (typeof LOCALES)[number];
  theme: (typeof THEMES)[number];
  density: (typeof DENSITIES)[number];
  failedLogins: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  passwordChangedAt: Date | null;
}

const userSchema = new Schema<UserDoc>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    status: { type: String, enum: ['active', 'disabled'], default: 'active', required: true },
    // Never loaded unless a query asks for it with select('+passwordHash').
    passwordHash: { type: String, select: false },
    phone: { type: String, default: null, trim: true },
    avatarFileId: { type: Schema.Types.ObjectId, default: null },
    locale: { type: String, enum: LOCALES, default: 'en' },
    theme: { type: String, enum: THEMES, default: 'light' },
    density: { type: String, enum: DENSITIES, default: 'comfortable' },
    failedLogins: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    passwordChangedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
export const User = mongoose.model<UserDoc>('User', userSchema);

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

export interface PropertyDoc {
  orgId?: mongoose.Types.ObjectId;
  name: string;
  slug: string;
  location: string;
  timezone: string;
  currency: string;
}

/** A hotel, resort or villa group site. The full settings arrive with the property step. */
const propertySchema = new Schema<PropertyDoc>({
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, lowercase: true, trim: true },
  location: { type: String, default: '', trim: true },
  timezone: { type: String, default: 'Asia/Dubai' },
  currency: { type: String, default: 'AED' },
});
propertySchema.plugin(tenancyPlugin, { softDelete: true });
propertySchema.index({ orgId: 1, slug: 1 }, { unique: true });
export const Property = mongoose.model<PropertyDoc>('Property', propertySchema);

export interface InviteDoc {
  orgId: mongoose.Types.ObjectId;
  email: string;
  role: Role;
  propertyId: mongoose.Types.ObjectId | null;
  tokenHash: string;
  expiresAt: Date;
  status: 'pending' | 'accepted' | 'revoked';
  acceptedAt: Date | null;
  createdAt: Date;
}

const inviteSchema = new Schema<InviteDoc>({
  email: { type: String, required: true, lowercase: true, trim: true },
  role: { type: String, enum: ROLES, required: true },
  propertyId: { type: Schema.Types.ObjectId, default: null },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  status: { type: String, enum: ['pending', 'accepted', 'revoked'], default: 'pending' },
  acceptedAt: { type: Date, default: null },
});
inviteSchema.plugin(tenancyPlugin);
inviteSchema.index({ orgId: 1, email: 1, status: 1 });
export const Invite = mongoose.model<InviteDoc>('Invite', inviteSchema);

export interface AuthSessionDoc {
  userId: mongoose.Types.ObjectId;
  orgId: mongoose.Types.ObjectId;
  /** All tokens descended from one login share a family, so theft of an old token kills the whole chain. */
  familyId: string;
  tokenHash: string;
  remember: boolean;
  expiresAt: Date;
  revokedAt: Date | null;
  rotatedAt: Date | null;
  userAgent: string;
  ip: string;
}

/** One row per refresh token. Global: refresh happens before any organization is in play. */
const sessionSchema = new Schema<AuthSessionDoc>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    orgId: { type: Schema.Types.ObjectId, required: true },
    familyId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    remember: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    rotatedAt: { type: Date, default: null },
    userAgent: { type: String, default: '' },
    ip: { type: String, default: '' },
  },
  { timestamps: true },
);
// Rows disappear a week after they expire.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });
export const AuthSession = mongoose.model<AuthSessionDoc>('AuthSession', sessionSchema);

export interface PasswordResetDoc {
  userId: mongoose.Types.ObjectId;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
}

const resetSchema = new Schema<PasswordResetDoc>({
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
});
resetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 3600 });
export const PasswordReset = mongoose.model<PasswordResetDoc>('PasswordReset', resetSchema);
