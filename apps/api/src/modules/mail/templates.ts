import { formatAed } from '@resort/shared';
import type { EmployeeDocumentType, NotificationKind } from '@resort/shared';
import type { MailMessage } from './mailer';

type Locale = 'en' | 'ar';

/**
 * Whole-sentence templates with `{placeholders}`, one set per language, so mail is never assembled from
 * fragments. Arabic falls back to English until it is translated.
 */
const en = {
    resetSubject: 'Reset your {product} password',
    resetBody:
      'Hi {name},\n\nWe received a request to reset your {product} password. Open this link within {minutes} minutes to choose a new one:\n\n{link}\n\nIf you did not ask for this, you can ignore this email.',
    inviteSubject: 'You are invited to {org} on {product}',
    inviteBody:
      'Hi,\n\n{inviter} invited you to join {org} on {product} as {role}. Open this link to accept and set your password:\n\n{link}\n\nThe invitation is valid for {days} days.',
    invoiceSubject: 'Tax invoice {number} from {property}',
    invoiceBody: 'Dear {name},\n\nThank you for staying with us. Your tax invoice {number} is attached as a PDF.\n\nKind regards,\n{property}',
    nightAuditSubject: '{property}: {date} is still open',
    nightAuditBody:
      'Hi {name},\n\nThe business day {date} at {property} has not been closed yet. Run the night audit to post the room charges and move to the next day:\n\n{link}',
    website_bookingSubject: 'New website booking {number} at {property}',
    website_bookingBody: 'Hi {name},\n\n{guest} booked on the website: {arrival} to {departure}, {amount} in total.\n\nOpen the booking:\n\n{link}',
    booking_cancelledSubject: 'Booking {number} at {property} was cancelled',
    booking_cancelledBody: 'Hi {name},\n\nThe booking {number} of {guest} from {arrival} to {departure} was cancelled.\n\nOpen the booking:\n\n{link}',
    deposit_unpaidSubject: 'Deposit of booking {number} at {property} is not paid',
    deposit_unpaidBody: 'Hi {name},\n\n{guest} arrives on {arrival}, and {amount} of the deposit has not been paid yet.\n\nOpen the booking:\n\n{link}',
    expense_approvalSubject: 'Expense {number} at {property} needs approval',
    expense_approvalBody: 'Hi {name},\n\n{by} handed in the expense {number} of {amount} ({category}). It waits for approval:\n\n{link}',
    documentsSubject: 'Staff documents to renew at {property}',
    documentsBody: 'Hi {name},\n\nThese staff documents at {property} need to be renewed:\n\n{list}\n\nThe whole list is here:\n\n{link}',
    documentExpires: '- {employee}: {document} expires on {date}',
    documentExpired: '- {employee}: {document} expired on {date}',
    document_passport: 'passport',
    document_visa: 'visa',
    document_emirates_id: 'Emirates ID',
    document_labour_card: 'labour card',
    document_contract: 'contract',
    creditNoteSubject: 'Credit note {number} from {property}',
    creditNoteBody: 'Dear {name},\n\nCredit note {number} is attached as a PDF. It corrects invoice {corrects}.\n\nKind regards,\n{property}',
};
const templates: Record<Locale, Partial<typeof en>> = { en, ar: {} };

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));
}

function pick(locale: Locale, key: keyof typeof en): string {
  return templates[locale][key] ?? en[key];
}

export function resetPasswordMail(
  to: string,
  locale: Locale,
  values: { name: string; product: string; link: string; minutes: number },
): MailMessage {
  return { to, subject: fill(pick(locale, 'resetSubject'), values), text: fill(pick(locale, 'resetBody'), values) };
}

export function inviteMail(
  to: string,
  locale: Locale,
  values: { inviter: string; org: string; product: string; role: string; link: string; days: number },
): MailMessage {
  return { to, subject: fill(pick(locale, 'inviteSubject'), values), text: fill(pick(locale, 'inviteBody'), values) };
}

export function notificationMail(to: string, locale: Locale, kind: NotificationKind, data: Record<string, string | number>): MailMessage {
  // Expiring documents have a mail of their own, which lists them.
  const key = kind === 'night_audit' ? 'nightAudit' : (kind as Exclude<NotificationKind, 'night_audit' | 'document_expiring'>);
  const values = typeof data.amount === 'number' ? { ...data, amount: formatAed(data.amount) } : data;
  return { to, subject: fill(pick(locale, `${key}Subject`), values), text: fill(pick(locale, `${key}Body`), values) };
}

export function documentExpiryMail(
  to: string,
  locale: Locale,
  values: { name: string; property: string; link: string },
  documents: { employee: string; type: EmployeeDocumentType; date: string; expired: boolean }[],
): MailMessage {
  const list = documents.map((d) => fill(pick(locale, d.expired ? 'documentExpired' : 'documentExpires'), { employee: d.employee, document: pick(locale, `document_${d.type}`), date: d.date })).join('\n');
  return { to, subject: fill(pick(locale, 'documentsSubject'), values), text: fill(pick(locale, 'documentsBody'), { ...values, list }) };
}

export function invoiceMail(
  to: string,
  locale: Locale,
  values: { kind: 'invoice' | 'credit_note'; number: string; name: string; property: string; corrects: string },
  attachment: NonNullable<MailMessage['attachments']>[number],
): MailMessage {
  const key = values.kind === 'invoice' ? 'invoice' : 'creditNote';
  return { to, subject: fill(pick(locale, `${key}Subject`), values), text: fill(pick(locale, `${key}Body`), values), attachments: [attachment] };
}
