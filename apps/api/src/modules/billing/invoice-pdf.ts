import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { vatSummary } from '@resort/shared';
import type { InvoiceDoc } from './models';
import { amount, day, percent, text } from './invoice-text';

const require = createRequire(import.meta.url);
export const FONTS = {
  body: require.resolve('@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf'),
  strong: require.resolve('@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf'),
  arabic: require.resolve('@expo-google-fonts/noto-sans-arabic/400Regular/NotoSansArabic_400Regular.ttf'),
};
export const INK = '#141414';
export const MUTED = '#6b6b6b';
export const LINE = '#d9d9d9';
export const ACCENT = '#ffd84d';
const MARGIN = 48;

export const isArabic = (s: string): boolean => /[\u0600-\u06ff]/.test(s);

/**
 * The invoice or credit note as an A4 PDF, drawn only from what was stored when it was issued, so it is the same
 * document every time. This file is the layout: a client's own format replaces it and nothing else.
 */
export function invoicePdf(doc: InvoiceDoc, logo: Buffer | null): Promise<Buffer> {
  const pdf = new PDFDocument({ size: 'A4', margin: MARGIN, bufferPages: true, info: { Title: `${text(doc.type)} ${doc.number}`, Author: doc.supplier.legalName } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (c: Buffer) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  for (const [name, file] of Object.entries(FONTS)) pdf.registerFont(name, file);

  const left = MARGIN;
  const width = pdf.page.width - MARGIN * 2;
  const right = left + width;
  const bottom = pdf.page.height - MARGIN - 24;

  type Style = { font?: 'body' | 'strong'; size?: number; color?: string; align?: 'left' | 'right'; width?: number };
  const styled = (s: string, { font = 'body', size = 9, color = INK }: Style) => pdf.font(isArabic(s) ? 'arabic' : font).fontSize(size).fillColor(color);
  /** Draws text at a place and returns how tall it was. */
  const put = (s: string, x: number, y: number, style: Style = {}): number => {
    if (!s) return 0;
    const options = { width: style.width ?? width, align: style.align ?? 'left', lineGap: 2, ...(isArabic(s) ? { features: [] } : {}) } as const;
    styled(s, style).text(s, x, y, options);
    return styled(s, style).heightOfString(s, options);
  };
  const stack = (rows: [string, Style?][], x: number, y: number, common: Style): number => rows.reduce((at, [s, style]) => (s ? at + put(s, x, at, { ...common, ...style }) + 2 : at), y);
  const rule = (y: number, color = LINE): void => void pdf.moveTo(left, y).lineTo(right, y).lineWidth(0.7).strokeColor(color).stroke();

  // ---- Supplier, logo and title
  const half = width / 2 - 12;
  const logoAtStart = doc.layout.logoPosition === 'start';
  const s = doc.supplier;
  let supplierY = MARGIN;
  let titleY = MARGIN;
  if (logo) {
    pdf.image(logo, logoAtStart ? left : right - 130, MARGIN, { fit: [130, 48], align: logoAtStart ? undefined : 'right' } as PDFKit.Mixins.ImageOption);
    if (logoAtStart) supplierY += 60;
    else titleY += 60;
  }
  supplierY = stack([[s.legalName, { font: 'strong', size: 12, color: INK }], [s.name === s.legalName ? '' : s.name], [s.address], [text('trn', { trn: s.trn }), { color: INK }], [[s.phone, s.email, s.website].filter(Boolean).join('   ')]], left, supplierY, { color: MUTED, width: half });
  const titleX = left + width / 2 + 12;
  titleY += put(text(doc.type), titleX, titleY, { font: 'strong', size: 20, width: half, align: 'right' }) + 8;
  const facts: [string, string][] = [
    [text('number'), doc.number],
    [text('issueDate'), day(doc.issueDate)],
    ...(doc.dueDate ? [[text('dueDate'), day(doc.dueDate)] as [string, string]] : []),
    [text('booking'), doc.folioNumber],
    ...(doc.invoiceNumber ? [[text('corrects'), doc.invoiceNumber] as [string, string]] : []),
  ];
  for (const [label, value] of facts) {
    put(label, titleX, titleY, { color: MUTED, width: half / 2 });
    titleY += Math.max(12, put(value, titleX + half / 2, titleY, { font: 'strong', width: half / 2, align: 'right' })) + 3;
  }
  let y = Math.max(supplierY, titleY) + 14;
  pdf.rect(left, y, width, 3).fill(ACCENT);
  y += 18;

  // ---- Customer and stay
  const c = doc.customer;
  const customerEnd = stack([[text('billTo'), { color: MUTED }], [c.name, { font: 'strong', size: 11 }], [c.address, { color: MUTED }], [c.trn ? text('trn', { trn: c.trn }) : '']], left, y, { width: half });
  const side: [string, Style?][] = [];
  if (doc.layout.showStay && doc.stay) side.push([text('stay'), { color: MUTED }], [text('stayValue', { from: day(doc.stay.from), to: day(doc.stay.to), units: doc.stay.units.join(', ') })]);
  if (doc.reason) side.push([text('reason'), { color: MUTED }], [doc.reason]);
  y = Math.max(customerEnd, stack(side, titleX, y, { width: half })) + 18;

  // ---- Lines
  const hasDiscount = doc.lines.some((l) => l.discount > 0);
  const numbers = [
    { key: 'quantity', w: 32, of: (l: InvoiceDoc['lines'][number]) => String(l.quantity) },
    { key: 'unitPrice', w: 60, of: (l: InvoiceDoc['lines'][number]) => amount(l.unitPrice) },
    ...(hasDiscount ? [{ key: 'discount', w: 54, of: (l: InvoiceDoc['lines'][number]) => amount(l.discount) } as const] : []),
    { key: 'net', w: 62, of: (l: InvoiceDoc['lines'][number]) => amount(l.net) },
    { key: 'vatRate', w: 38, of: (l: InvoiceDoc['lines'][number]) => percent(l.vatRate) },
    { key: 'vat', w: 52, of: (l: InvoiceDoc['lines'][number]) => amount(l.vat) },
    { key: 'total', w: 66, of: (l: InvoiceDoc['lines'][number]) => amount(l.total) },
  ] as const;
  const descriptionWidth = width - numbers.reduce((sum, n) => sum + n.w, 0) - 8;
  const row = (description: string, cell: (n: (typeof numbers)[number]) => string, style: Style): number => {
    let x = right - numbers.reduce((sum, n) => sum + n.w, 0);
    const h = put(description, left, y, { ...style, width: descriptionWidth });
    for (const n of numbers) {
      put(cell(n), x, y, { ...style, width: n.w, align: 'right' });
      x += n.w;
    }
    return h;
  };
  const header = (): void => {
    y += Math.max(12, row(text('description'), (n) => text(n.key), { color: MUTED, size: 8 })) + 5;
    rule(y, INK);
    y += 7;
  };
  const room = (needed: number, onNewPage?: () => void): void => {
    if (y + needed <= bottom) return;
    pdf.addPage();
    y = MARGIN;
    onNewPage?.();
  };
  header();
  for (const line of doc.lines) {
    const needed = styled(line.description, { size: 8.5 }).heightOfString(line.description, { width: descriptionWidth, lineGap: 2 });
    room(needed + 14, header);
    y += Math.max(needed, row(line.description, (n) => n.of(line), { size: 8.5 })) + 6;
    rule(y);
    y += 7;
  }

  // ---- Totals
  const summary = vatSummary(doc.lines);
  const showPayments = doc.type === 'invoice' && doc.layout.showPayments;
  room(60 + summary.length * 16 + (showPayments ? 40 : 0));
  y += 6;
  const totalsX = left + width * 0.45;
  const totalsWidth = right - totalsX;
  const sum = (label: string, value: string, style: Style = {}): void => {
    put(label, totalsX, y, { color: MUTED, ...style, width: totalsWidth * 0.65 });
    y += Math.max(12, put(value, totalsX + totalsWidth * 0.5, y, { ...style, width: totalsWidth * 0.5, align: 'right' })) + 4;
  };
  sum(text('subtotal'), amount(doc.net));
  for (const v of summary) sum(text('vatAt', { rate: percent(v.rate), net: amount(v.net) }), amount(v.vat));
  pdf.moveTo(totalsX, y).lineTo(right, y).lineWidth(1).strokeColor(INK).stroke();
  y += 7;
  sum(text(doc.type === 'invoice' ? 'grandTotal' : 'creditTotal'), `AED ${amount(doc.total)}`, { font: 'strong', size: 11, color: INK });
  if (showPayments) {
    sum(text('paid'), amount(doc.paid));
    sum(text('due'), `AED ${amount(Math.max(0, doc.total - doc.paid))}`, { font: 'strong', color: INK });
  }

  // ---- Bank details and notes
  const notes: [string, Style?][] = [
    ...(doc.type === 'invoice' && doc.layout.bankDetails ? ([[text('bank'), { font: 'strong', color: INK }], [doc.layout.bankDetails]] as [string, Style?][]) : []),
    [doc.footerNote],
    [text('currency')],
  ];
  room(40 + notes.reduce((h, [n]) => h + (n ? styled(n, { size: 8.5 }).heightOfString(n, { width, lineGap: 2 }) + 2 : 0), 0));
  stack(notes, left, y + 18, { color: MUTED, size: 8.5 });

  // ---- Page numbers
  const { count } = pdf.bufferedPageRange();
  for (let i = 0; i < count; i += 1) {
    pdf.switchToPage(i);
    pdf.page.margins.bottom = 0; // otherwise text this low starts another page
    put(`${doc.number}`, left, pdf.page.height - MARGIN + 4, { size: 8, color: MUTED });
    put(text('page', { page: i + 1, pages: count }), left, pdf.page.height - MARGIN + 4, { size: 8, color: MUTED, align: 'right' });
  }
  pdf.end();
  return done;
}
