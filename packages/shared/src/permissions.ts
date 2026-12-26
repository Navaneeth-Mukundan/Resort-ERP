/**
 * Permission keys: `<resource>.<action>`. The API checks these, never role names.
 * Roles (roles.ts) are just named sets of keys, so a custom role later is only a new set.
 */
export const PERMISSIONS = [
  // Bookings and guests
  'bookings.view',
  'bookings.create',
  'bookings.update',
  'bookings.cancel',
  // Let a guest leave with money still owed (a written reason is required and logged)
  'bookings.checkOutUnpaid',
  // Take back a check-in or check-out made by mistake, on the same day
  'bookings.undoStay',
  // Close the business day
  'nightAudit.run',
  'guests.view',
  'guests.manage',
  'guests.idDocuments.view',
  // Properties
  'properties.view',
  'properties.manage',
  // Units, rates, housekeeping
  'units.view',
  'units.manage',
  'rates.view',
  'rates.manage',
  'housekeeping.view',
  'housekeeping.manage',
  // Money
  'payments.view',
  'payments.record',
  'payments.refund',
  'invoices.view',
  'invoices.issue',
  // Credit notes
  'invoices.manage',
  'expenses.view',
  'expenses.create',
  'expenses.approve',
  // Approve their own expense above the limit, and reopen a reconciled petty cash month
  'expenses.override',
  // People
  'employees.view',
  'employees.manage',
  // Passports, visas and other papers of the staff. Every opened file is logged
  'employees.documents.view',
  // Salaries, bank accounts and WPS numbers
  'payroll.view',
  'payroll.run',
  // Insight and administration
  'reports.operational.view',
  'reports.financial.view',
  'audit.view',
  'files.view',
  'files.upload',
  'settings.view',
  'settings.manage',
  'users.view',
  'users.manage',
  'org.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}
