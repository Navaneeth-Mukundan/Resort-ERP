import mongoose, { Schema } from 'mongoose';
import {
  ALL_OPTIONS,
  POLICY_TOPICS,
  NO_STAY_FEE,
  STAY_FEE_MODES,
  DENSITIES,
  EMIRATES,
  LOCALES,
  LOGO_POSITIONS,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  SETUP_STEPS,
  THEMES,
} from '@resort/shared';
import type { InvoiceSettings, NotificationKind, Permission, PropertyOptions, PropertyPolicies, RoleRef, StayFee } from '@resort/shared';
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
  /** Kinds of notification this person does not want by email. */
  emailOff?: NotificationKind[];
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
    emailOff: { type: [String], default: undefined },
  },
  { timestamps: true },
);
export const User = mongoose.model<UserDoc>('User', userSchema);

const organizationSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    legalName: { type: String, default: '', trim: true },
    trn: { type: String, default: '', trim: true },
    address: { type: String, default: '', trim: true },
    currency: { type: String, default: 'AED' },
    timezone: { type: String, default: 'Asia/Dubai' },
  },
  { timestamps: true },
);
export const Organization = mongoose.model('Organization', organizationSchema);

export interface MembershipDoc {
  orgId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  /** `null` = the role applies to every property of the organization. */
  propertyId: mongoose.Types.ObjectId | null;
  /** A system role, or the id of a custom one. */
  role: RoleRef;
}

/** One role for one user, in one organization, optionally limited to one property. */
const membershipSchema = new Schema<MembershipDoc>({
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  propertyId: { type: Schema.Types.ObjectId, default: null },
  role: { type: String, required: true },
});
membershipSchema.plugin(tenancyPlugin);
membershipSchema.index({ orgId: 1, userId: 1, propertyId: 1, role: 1 }, { unique: true });
export const Membership = mongoose.model<MembershipDoc>('Membership', membershipSchema);

export interface RoleDoc {
  orgId?: mongoose.Types.ObjectId;
  name: string;
  permissions: Permission[];
}
/** Roles an owner made. The system roles live in code. */
const roleSchema = new Schema<RoleDoc>({ name: { type: String, required: true, trim: true }, permissions: { type: [String], default: [] } });
roleSchema.plugin(tenancyPlugin);
roleSchema.index({ orgId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
export const RoleModel = mongoose.model<RoleDoc>('Role', roleSchema);

export interface PropertyDoc {
  orgId?: mongoose.Types.ObjectId;
  name: string;
  slug: string;
  code: string;
  type: (typeof PROPERTY_TYPES)[number];
  status: (typeof PROPERTY_STATUSES)[number];
  /** Where the add-property wizard stopped, so the owner can leave and come back. */
  setupStep: (typeof SETUP_STEPS)[number];
  address: { line1: string; line2: string; city: string; emirate: (typeof EMIRATES)[number] };
  /** Short place name for cards and the switcher. */
  location: string;
  geo: { lat: number; lng: number } | null;
  contact: { phone: string; email: string; website: string };
  checkInTime: string;
  checkOutTime: string;
  weekendDays: number[];
  earlyCheckInFee: StayFee;
  lateCheckOutFee: StayFee;
  timezone: string;
  currency: string;
  taxProfile: { vatRegistered: boolean; trn: string; notes: string };
  invoiceSettings: InvoiceSettings;
  /** Absent until the property sets its own approval limit. */
  expenseSettings?: { approvalThreshold?: number };
  policies?: Partial<PropertyPolicies>;
  /** Absent until someone narrows them down: everything is offered. */
  options?: Partial<PropertyOptions>;
  logoFileId?: mongoose.Types.ObjectId | null;
  /** File ids, in display order; the first is the cover. */
  photoIds: mongoose.Types.ObjectId[];
}

/** A hotel, resort or villa compound. Rows created before step 6 lack the newer fields, which default on read. */
const text = (extra: Record<string, unknown> = {}) => ({ type: String, default: '', trim: true, ...extra });
const stayFee = { mode: { type: String, enum: STAY_FEE_MODES, default: NO_STAY_FEE.mode }, value: { type: Number, default: NO_STAY_FEE.value, min: 0 } };
const propertySchema = new Schema<PropertyDoc>({
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, lowercase: true, trim: true },
  code: { type: String, required: true, uppercase: true, trim: true },
  type: { type: String, enum: PROPERTY_TYPES, default: 'resort' },
  status: { type: String, enum: PROPERTY_STATUSES, default: 'active' },
  setupStep: { type: String, enum: SETUP_STEPS, default: 'details' },
  address: {
    line1: text(),
    line2: text(),
    city: text(),
    emirate: { type: String, enum: EMIRATES, default: 'abu_dhabi' },
  },
  location: text(),
  geo: { type: new Schema({ lat: Number, lng: Number }, { _id: false }), default: null },
  contact: { phone: text(), email: text({ lowercase: true }), website: text() },
  checkInTime: { type: String, default: '14:00' },
  checkOutTime: { type: String, default: '11:00' },
  weekendDays: { type: [Number], default: [5, 6] },
  earlyCheckInFee: stayFee,
  lateCheckOutFee: stayFee,
  timezone: { type: String, default: 'Asia/Dubai' },
  currency: { type: String, default: 'AED' },
  taxProfile: {
    vatRegistered: { type: Boolean, default: false },
    trn: text(),
    notes: text(),
  },
  invoiceSettings: {
    legalName: text(),
    prefix: text({ uppercase: true }),
    footerNote: text(),
    paymentTermsDays: { type: Number, default: 0 },
    autoIssue: { type: Boolean, default: true },
    logoPosition: { type: String, enum: LOGO_POSITIONS, default: 'start' },
    showStay: { type: Boolean, default: true },
    showPayments: { type: Boolean, default: true },
    bankDetails: text(),
  },
  expenseSettings: { approvalThreshold: { type: Number, min: 0 } },
  policies: Object.fromEntries(POLICY_TOPICS.map((k) => [k, text()])),
  options: Object.fromEntries((Object.keys(ALL_OPTIONS) as (keyof PropertyOptions)[]).map((k) => [k, { type: [String], default: undefined }])),
  logoFileId: { type: Schema.Types.ObjectId, default: null },
  photoIds: { type: [Schema.Types.ObjectId], default: [] },
});
propertySchema.plugin(tenancyPlugin, { softDelete: true });
propertySchema.index({ orgId: 1, slug: 1 }, { unique: true });
propertySchema.index({ orgId: 1, code: 1 }, { unique: true });
export const Property = mongoose.model<PropertyDoc>('Property', propertySchema);

export interface InviteDoc {
  orgId: mongoose.Types.ObjectId;
  email: string;
  role: RoleRef;
  propertyId: mongoose.Types.ObjectId | null;
  /** The employee this account will belong to. */
  employeeId?: mongoose.Types.ObjectId | null;
  tokenHash: string;
  expiresAt: Date;
  status: 'pending' | 'accepted' | 'revoked';
  acceptedAt: Date | null;
  createdAt: Date;
}

const inviteSchema = new Schema<InviteDoc>({
  email: { type: String, required: true, lowercase: true, trim: true },
  role: { type: String, required: true },
  propertyId: { type: Schema.Types.ObjectId, default: null },
  employeeId: { type: Schema.Types.ObjectId, default: null },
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
