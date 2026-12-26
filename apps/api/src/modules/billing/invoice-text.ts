/** The words printed on invoices and credit notes: whole phrases per language, like the mail templates. Arabic invoices come in Phase 2. */
const en = {
  invoice: 'Tax Invoice',
  credit_note: 'Tax Credit Note',
  trn: 'TRN {trn}',
  billTo: 'Bill to',
  number: 'Number',
  issueDate: 'Issue date',
  dueDate: 'Due date',
  booking: 'Reference',
  corrects: 'Corrects invoice',
  reason: 'Reason',
  stay: 'Stay',
  stayValue: '{from} to {to}, {units}',
  description: 'Description',
  quantity: 'Qty',
  unitPrice: 'Unit price',
  discount: 'Discount',
  net: 'Net',
  vatRate: 'VAT %',
  vat: 'VAT',
  total: 'Total',
  subtotal: 'Total excluding VAT',
  vatAt: 'VAT at {rate} on {net}',
  grandTotal: 'Total including VAT',
  creditTotal: 'Total credited including VAT',
  paid: 'Paid by issue date',
  due: 'Balance due',
  bank: 'Bank details',
  currency: 'All amounts are in UAE dirhams (AED).',
  page: 'Page {page} of {pages}',
  room: '{unit}, {from} to {to}',
  extra_guests: 'Extra guests, {unit}, {from} to {to}',
  cancellation_fee: 'Cancellation fee',
  creditedEarlier: 'Credit note {number}, {description}',
};
export type TextKey = keyof typeof en;

export const text = (key: TextKey, values: Record<string, string | number> = {}): string => en[key].replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));

/** `2026-12-25` as `25 Dec 2026`. */
export const day = (date: string): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
export const percent = (basisPoints: number): string => `${basisPoints / 100}%`;
/** Fils as `12,450.00`; the currency is stated once on the page. */
export const amount = (fils: number): string => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(fils / 100);
