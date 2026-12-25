import mongoose, { Schema } from 'mongoose';
import { COUNTRY_CODES, GUEST_TITLES, ID_SIDES, ID_TYPES } from '@resort/shared';
import type { GuestFields, IdSide } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

type Id = mongoose.Types.ObjectId;

/**
 * Guests belong to the organization, not to one property: the same person can stay at any of its
 * properties. The `*Key` fields are what duplicate detection compares.
 */
export interface GuestDoc extends GuestFields {
  orgId?: Id;
  idNumberKey: string;
  blacklisted: boolean;
  blacklistReason: string;
  blacklistedAt: Date | null;
  stayCount: number;
  totalSpend: number;
  mergedIntoId: Id | null;
  createdAt: Date;
  updatedAt: Date;
}

const guestSchema = new Schema<GuestDoc>({
  title: { type: String, enum: [...GUEST_TITLES, ''], default: '' },
  firstName: { type: String, required: true, trim: true, maxlength: 60 },
  lastName: { type: String, required: true, trim: true, maxlength: 60 },
  nationality: { type: String, enum: [...COUNTRY_CODES, ''], default: '' },
  idType: { type: String, enum: [...ID_TYPES, ''], default: '' },
  idNumber: { type: String, default: '', maxlength: 40 },
  idNumberKey: { type: String, default: '' },
  idExpiry: { type: String, default: '' },
  dateOfBirth: { type: String, default: '' },
  phone: { type: String, default: '' },
  email: { type: String, default: '' },
  address: { type: String, default: '', maxlength: 300 },
  company: { type: String, default: '', maxlength: 120 },
  vip: { type: Boolean, default: false },
  tags: { type: [String], default: [] },
  preferences: { type: String, default: '', maxlength: 1000 },
  notes: { type: String, default: '', maxlength: 2000 },
  marketingConsent: { type: Boolean, default: false },
  blacklisted: { type: Boolean, default: false },
  blacklistReason: { type: String, default: '', maxlength: 500 },
  blacklistedAt: { type: Date, default: null },
  stayCount: { type: Number, default: 0, min: 0 },
  totalSpend: { type: Number, default: 0, min: 0 },
  mergedIntoId: { type: Schema.Types.ObjectId, default: null },
});
guestSchema.plugin(tenancyPlugin, { property: 'none', softDelete: true });
guestSchema.index({ orgId: 1, lastName: 1, firstName: 1 });
guestSchema.index({ orgId: 1, idNumberKey: 1 });
guestSchema.index({ orgId: 1, phone: 1 });
guestSchema.index({ orgId: 1, email: 1 });
guestSchema.index({ orgId: 1, tags: 1 });
export const Guest = mongoose.model<GuestDoc>('Guest', guestSchema);

export interface GuestDocumentDoc {
  orgId?: Id;
  guestId: Id;
  side: IdSide;
  mimeType: string;
  /** Size of the original image, not of the encrypted file. */
  size: number;
  storageKey: string;
  createdAt: Date;
}

const guestDocumentSchema = new Schema<GuestDocumentDoc>({
  guestId: { type: Schema.Types.ObjectId, required: true, index: true },
  side: { type: String, enum: ID_SIDES, required: true },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true, min: 0 },
  storageKey: { type: String, required: true, unique: true },
});
guestDocumentSchema.plugin(tenancyPlugin, { property: 'none', softDelete: true });
export const GuestDocument = mongoose.model<GuestDocumentDoc>('GuestDocument', guestDocumentSchema);
