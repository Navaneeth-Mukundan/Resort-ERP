import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { REPORT_TEXT } from '@resort/shared';
import type { ReportCell, ReportColumn, ReportData, ReportFormat, ReportTable, ReportWords } from '@resort/shared';
import { ACCENT, FONTS, INK, LINE, MUTED, isArabic } from '../billing/invoice-pdf';
import { amount, day } from '../billing/invoice-text';

export interface ReportHeading {
  /** The company on the letterhead. */
  company: string;
  /** The TRN and address of one property; empty for several. */
  details: string;
  logo: Buffer | null;
  createdAt: string;
}

const word = (list: ReportWords, key: string): string => (REPORT_TEXT[list] as Record<string, string>)[key] ?? key;
const fill = (key: keyof typeof REPORT_TEXT.labels, values: Record<string, string | number>): string => REPORT_TEXT.labels[key].replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));
const countries = new Intl.DisplayNames(['en'], { type: 'region' });
const monthName = (m: string): string => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`));
const headerOf = (c: ReportColumn): string => c.label ?? word('columns', c.key);
/** Text of a cell that is not a number: a word, a day, a country, or what it says. */
function textOf(cell: string, format: ReportFormat): string {
  if (cell.startsWith('#')) return word('values', cell.slice(1));
  if (cell === '') return '';
  if (format === 'day') return day(cell);
  if (format === 'month') return monthName(cell);
  return format === 'country' ? (countries.of(cell) ?? cell) : cell;
}
function show(cell: ReportCell, format: ReportFormat): string {
  if (cell === null) return '';
  if (typeof cell === 'string') return textOf(cell, format);
  if (format === 'money') return amount(cell);
  return format === 'percent' ? `${(cell * 100).toFixed(1)}%` : cell.toLocaleString('en-US');
}
const isNumeric = (f: ReportFormat): boolean => f === 'money' || f === 'number' || f === 'percent';
const titleOf = (r: ReportData): string => word('titles', r.id);
const placeOf = (r: ReportData): string => (r.properties.length === 1 ? r.properties[0]!.name : `${REPORT_TEXT.labels.all}: ${r.properties.map((p) => p.name).join(', ')}`);
const periodOf = (r: ReportData): string => fill('period', { from: day(r.from), to: day(r.to) });
const notesOf = (r: ReportData): string[] => [...r.notes.map((n) => word('notes', n)), ...([...r.figures, ...r.tables.flatMap((t) => t.columns)].some((x) => x.format === 'money') ? [REPORT_TEXT.labels.currency] : [])];

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

const EXCEL_FORMAT: Partial<Record<ReportFormat, string>> = { money: '#,##0.00;[Red]-#,##0.00', percent: '0.0%', number: '#,##0.##', day: 'd mmm yyyy' };
const argb = (hex: string) => ({ argb: `FF${hex.slice(1).toUpperCase()}` });
/** Real numbers and dates, so that the accountant can add, sort and filter. */
function excelValue(cell: ReportCell, format: ReportFormat): string | number | Date | null {
  if (typeof cell === 'number') return format === 'money' ? cell / 100 : cell;
  if (cell && format === 'day' && !cell.startsWith('#')) return new Date(`${cell}T00:00:00Z`);
  return cell === null ? null : textOf(cell, format);
}

/** A sheet with the figures and one per table. The names of the sheets are at most 31 characters. */
export async function reportExcel(r: ReportData, h: ReportHeading): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = h.company;
  const top = (sheet: ExcelJS.Worksheet, title: string) => {
    sheet.addRow([title]).font = { bold: true, size: 14 };
    for (const line of [h.company, h.details, placeOf(r), periodOf(r)].filter(Boolean)) sheet.addRow([line]).font = { color: argb(MUTED) };
    sheet.addRow([]);
  };
  const summary = book.addWorksheet('Summary');
  top(summary, titleOf(r));
  for (const f of r.figures) {
    const row = summary.addRow([word('figures', f.key), excelValue(f.value, f.format)]);
    row.getCell(2).numFmt = EXCEL_FORMAT[f.format] ?? '';
    row.getCell(2).font = { bold: true };
  }
  summary.addRow([]);
  for (const n of [...notesOf(r), fill('created', { at: h.createdAt })]) summary.addRow([n]).font = { italic: true, color: argb(MUTED) };
  summary.getColumn(1).width = 38;
  summary.getColumn(2).width = 20;

  for (const t of r.tables) {
    const sheet = book.addWorksheet(word('tables', t.key).slice(0, 31), { pageSetup: { paperSize: 9, orientation: t.columns.length > 6 ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    top(sheet, word('tables', t.key));
    const header = sheet.addRow(t.columns.map(headerOf));
    header.eachCell((cell, i) => {
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: argb(ACCENT) };
      cell.alignment = { horizontal: isNumeric(t.columns[i - 1]!.format) ? 'right' : 'left' };
    });
    sheet.views = [{ state: 'frozen', ySplit: header.number }];
    sheet.pageSetup.printTitlesRow = `${header.number}:${header.number}`;
    if (t.rows.length > 0) sheet.autoFilter = { from: { row: header.number, column: 1 }, to: { row: header.number + t.rows.length, column: t.columns.length } };
    const write = (cells: ReportCell[], bold: boolean) => {
      const row = sheet.addRow(cells.map((c, i) => excelValue(c, t.columns[i]!.format)));
      cells.forEach((c, i) => {
        const format = t.columns[i]!.format;
        const cell = row.getCell(i + 1);
        if (EXCEL_FORMAT[format]) cell.numFmt = EXCEL_FORMAT[format];
        if (isNumeric(format)) cell.alignment = { horizontal: 'right' };
        if (bold) {
          cell.font = { bold: true };
          cell.border = { top: { style: 'thin', color: argb(INK) } };
        }
      });
    };
    t.rows.forEach((cells, i) => write(cells, t.strong?.includes(i) ?? false));
    if (t.total) write(t.total, true);
    if (t.rows.length === 0) sheet.addRow([REPORT_TEXT.labels.empty]);
    t.columns.forEach((c, i) => {
      const longest = Math.max(headerOf(c).length, ...t.rows.slice(0, 500).map((row) => show(row[i]!, c.format).length));
      sheet.getColumn(i + 1).width = Math.min(44, Math.max(11, longest + 3));
    });
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const MARGIN = 40;
const PAD = 8;

/** A4, ready to print: letterhead, the figures, then every table with its header repeated on each page. */
export function reportPdf(r: ReportData, h: ReportHeading): Promise<Buffer> {
  const wide = r.tables.some((t) => t.columns.length > 7);
  const pdf = new PDFDocument({ size: 'A4', layout: wide ? 'landscape' : 'portrait', margin: MARGIN, bufferPages: true, info: { Title: `${titleOf(r)}, ${periodOf(r)}`, Author: h.company } });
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
  const bottom = pdf.page.height - MARGIN - 20;

  type Style = { strong?: boolean; size?: number; color?: string; align?: 'left' | 'right'; width?: number };
  const set = (s: string, { strong, size = 9, color = INK }: Style) => pdf.font(isArabic(s) ? 'arabic' : strong ? 'strong' : 'body').fontSize(size).fillColor(color);
  const options = (s: string, style: Style) => ({ width: style.width ?? width, align: style.align ?? ('left' as const), lineGap: 1.5, ...(isArabic(s) ? { features: [] } : {}) });
  const height = (s: string, style: Style = {}): number => (s ? set(s, style).heightOfString(s, options(s, style)) : 0);
  const put = (s: string, x: number, y: number, style: Style = {}): number => {
    if (!s) return 0;
    const tall = height(s, style);
    set(s, style).text(s, x, y, options(s, style));
    return tall;
  };
  const rule = (y: number, color = LINE, weight = 0.6): void => void pdf.moveTo(left, y).lineTo(right, y).lineWidth(weight).strokeColor(color).stroke();

  // ---- Letterhead
  const half = width / 2 - 12;
  const rightHalf = left + width / 2 + 12;
  let y = MARGIN;
  if (h.logo) {
    pdf.image(h.logo, left, y, { fit: [120, 40] });
    y += 48;
  }
  y += put(h.company, left, y, { strong: true, size: 11, width: half }) + 2;
  y += put(h.details, left, y, { color: MUTED, size: 8.5, width: half });
  let side = MARGIN;
  side += put(titleOf(r), rightHalf, side, { strong: true, size: 17, width: half, align: 'right' }) + 4;
  side += put(periodOf(r), rightHalf, side, { width: half, align: 'right' }) + 2;
  side += put(placeOf(r), rightHalf, side, { color: MUTED, width: half, align: 'right' });
  y = Math.max(y, side) + 12;
  pdf.rect(left, y, width, 3).fill(ACCENT);
  y += 18;

  // ---- Figures
  const cell = width / Math.max(1, r.figures.length);
  const label: Style = { color: MUTED, size: 8.5, width: cell - PAD };
  const labels = Math.max(0, ...r.figures.map((f) => height(word('figures', f.key), label)));
  r.figures.forEach((f, i) => {
    put(word('figures', f.key), left + i * cell, y, label);
    put(`${f.format === 'money' ? 'AED ' : ''}${show(f.value, f.format)}`, left + i * cell, y + labels + 3, { strong: true, size: 13, width: cell - PAD });
  });
  y += labels + 35;

  // ---- Tables
  const drawTable = (t: ReportTable): void => {
    const size = t.columns.length > 8 ? 7.5 : 8.5;
    const strings = [...t.rows, ...(t.total ? [t.total] : [])].map((row) => row.map((c, i) => show(c, t.columns[i]!.format)));
    // Each column asks for its longest text. When there is too little room the columns with words give way first.
    // One point more than it measures: a width that fits exactly wraps on rounding.
    const measure = (s: string, strong = false) => set(s, { size, strong }).widthOfString(s, isArabic(s) ? { features: [] } : {}) + PAD + 1;
    const longestWord = (s: string) => Math.max(0, ...s.split(/\s+/).map((w) => measure(`${w} `, true)));
    // Numbers end at the right edge of their column, so what follows them starts a little later.
    const number = (i: number) => i >= 0 && isNumeric(t.columns[i]!.format);
    const offset = (i: number) => (number(i) || number(i - 1) ? PAD : 0);
    const taken = (i: number) => (!number(i) && number(i - 1) ? PAD * 2 : PAD);
    const wanted = t.columns.map((c, i) => taken(i) - PAD + Math.max(longestWord(headerOf(c)), ...strings.map((row, k) => measure(row[i]!, k >= t.rows.length || t.strong?.includes(k)))));
    const fixed = t.columns.map((c, i) => (c.format === 'text' || c.format === 'country' ? 0 : wanted[i]!));
    const free = width - fixed.reduce((s, w) => s + w, 0);
    const words = t.columns.map((_, i) => (fixed[i]! > 0 ? 0 : wanted[i]!));
    const ask = words.reduce((s, w) => s + w, 0);
    const widths = t.columns.map((_, i) => (fixed[i]! > 0 ? fixed[i]! : ask > 0 ? (words[i]! * Math.max(free, width * 0.2)) / ask : 0));
    const scale = width / Math.max(1, widths.reduce((s, w) => s + w, 0));
    const w = widths.map((x) => x * scale);
    const x = w.map((_, i) => left + w.slice(0, i).reduce((s, n) => s + n, 0));
    const styleOf = (i: number, strong: boolean): Style => ({ size, strong, width: w[i]! - taken(i), align: number(i) ? 'right' : 'left' });

    const headers = t.columns.map(headerOf);
    const header = (): void => {
      const tall = Math.max(...headers.map((s, i) => height(s, styleOf(i, true))));
      headers.forEach((s, i) => put(s, x[i]! + offset(i), y + tall - height(s, styleOf(i, true)), { ...styleOf(i, true), color: MUTED }));
      y += tall + 4;
      rule(y, INK, 0.8);
      y += 5;
    };
    const title = word('tables', t.key);
    const page = (): void => {
      pdf.addPage();
      y = MARGIN;
    };
    if (y + 80 > bottom) page();
    y += put(title, left, y, { strong: true, size: 11 }) + 8;
    if (t.rows.length === 0) {
      y += put(REPORT_TEXT.labels.empty, left, y, { color: MUTED }) + 20;
      return;
    }
    header();
    strings.forEach((row, k) => {
      const strong = k >= t.rows.length || (t.strong?.includes(k) ?? false);
      const tall = Math.max(10, ...row.map((s, i) => height(s, styleOf(i, strong))));
      if (y + tall + 8 > bottom) {
        page();
        header();
      }
      if (strong) rule(y - 4, INK, 0.8);
      row.forEach((s, i) => put(s, x[i]! + offset(i), y, styleOf(i, strong)));
      y += tall + 4;
      rule(y);
      y += 4;
    });
    y += 18;
  };
  r.tables.forEach(drawTable);

  // ---- Notes
  const notes = notesOf(r);
  if (y + notes.reduce((s, n) => s + height(n, { size: 8 }) + 3, 0) > bottom) {
    pdf.addPage();
    y = MARGIN;
  }
  for (const n of notes) y += put(n, left, y, { size: 8, color: MUTED }) + 3;

  // ---- Page numbers
  const { count } = pdf.bufferedPageRange();
  for (let i = 0; i < count; i += 1) {
    pdf.switchToPage(i);
    pdf.page.margins.bottom = 0; // otherwise text this low starts another page
    put(fill('created', { at: h.createdAt }), left, pdf.page.height - MARGIN + 6, { size: 8, color: MUTED });
    put(fill('page', { page: i + 1, pages: count }), left, pdf.page.height - MARGIN + 6, { size: 8, color: MUTED, align: 'right' });
  }
  pdf.end();
  return done;
}
