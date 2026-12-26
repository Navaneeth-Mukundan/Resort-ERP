import type { EmployeeDocumentType } from '@resort/shared';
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

export function nightAuditMail(to: string, locale: Locale, values: { name: string; property: string; date: string; link: string }): MailMessage {
  return { to, subject: fill(pick(locale, 'nightAuditSubject'), values), text: fill(pick(locale, 'nightAuditBody'), values) };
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
