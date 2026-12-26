import { z } from 'zod';
import type { Permission } from './permissions';

export const NOTIFICATION_KINDS = ['website_booking', 'booking_cancelled', 'deposit_unpaid', 'expense_approval', 'document_expiring', 'night_audit'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Who is told: people who hold this key at the property, so nobody hears about something they cannot open. */
export const NOTIFICATION_PERMISSION: Record<NotificationKind, Permission> = {
  website_booking: 'bookings.update',
  booking_cancelled: 'bookings.update',
  deposit_unpaid: 'payments.record',
  expense_approval: 'expenses.approve',
  document_expiring: 'employees.documents.view',
  night_audit: 'nightAudit.run',
};

/** Raw values (days, fils, names); the reader's language decides how they look. */
export type NotificationData = Record<string, string | number>;

export interface NotificationRecord {
  id: string;
  kind: NotificationKind;
  propertyId: string;
  data: NotificationData;
  /** Page of the property, e.g. `bookings/<id>`. */
  path: string;
  read: boolean;
  createdAt: string;
}
export interface NotificationList {
  items: NotificationRecord[];
  unread: number;
}

/** Every kind that is left out stays as it is. */
export const notificationPreferencesSchema = z.object({ email: z.partialRecord(z.enum(NOTIFICATION_KINDS), z.boolean()) }).strict();
export type NotificationPreferencesInput = z.input<typeof notificationPreferencesSchema>;
export interface NotificationPreferences {
  /** Only the kinds this person can get. */
  email: Partial<Record<NotificationKind, boolean>>;
}
