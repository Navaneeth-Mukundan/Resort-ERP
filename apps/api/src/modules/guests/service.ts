import type { Types } from 'mongoose';
import { normalizeIdNumber } from '@resort/shared';
import type { DuplicateReason, GuestDocumentRecord, GuestRecord } from '@resort/shared';
import type { GuestDoc, GuestDocumentDoc } from './models';

type WithId<T> = T & { _id: Types.ObjectId };

export const maskIdNumber = (value: string): string => (value === '' ? '' : value.length > 4 ? `•••• ${value.slice(-4)}` : '••••');

export function toDocumentRecord(doc: WithId<GuestDocumentDoc>): GuestDocumentRecord {
  return { id: String(doc._id), side: doc.side, mimeType: doc.mimeType, size: doc.size, uploadedAt: doc.createdAt.toISOString() };
}

export function toGuestRecord(doc: WithId<GuestDoc>, documents: WithId<GuestDocumentDoc>[], canSeeIds: boolean): GuestRecord {
  return {
    id: String(doc._id),
    title: doc.title,
    firstName: doc.firstName,
    lastName: doc.lastName,
    nationality: doc.nationality,
    idType: doc.idType,
    idNumber: canSeeIds ? doc.idNumber : maskIdNumber(doc.idNumber),
    idNumberMasked: !canSeeIds && doc.idNumber !== '',
    idExpiry: doc.idExpiry,
    dateOfBirth: doc.dateOfBirth,
    phone: doc.phone,
    email: doc.email,
    address: doc.address,
    company: doc.company,
    vip: doc.vip,
    tags: doc.tags,
    preferences: doc.preferences,
    notes: doc.notes,
    marketingConsent: doc.marketingConsent,
    blacklisted: doc.blacklisted,
    blacklistReason: doc.blacklistReason,
    blacklistedAt: doc.blacklistedAt ? doc.blacklistedAt.toISOString() : null,
    stayCount: doc.stayCount,
    totalSpend: doc.totalSpend,
    documents: documents.map(toDocumentRecord),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/** The columns duplicate detection compares, derived from what the user typed. */
export const matchKeys = (fields: { idNumber?: string; phone?: string; email?: string }) => ({
  idNumberKey: normalizeIdNumber(fields.idNumber ?? ''),
  phone: fields.phone ?? '',
  email: (fields.email ?? '').toLowerCase(),
});

export const REASON_FIELD: Record<DuplicateReason, 'idNumberKey' | 'phone' | 'email'> = { idNumber: 'idNumberKey', phone: 'phone', email: 'email' };
