import ExcelJS from 'exceljs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { MAX_IMPORT_ROWS } from '@resort/shared';
import { AppError, invalid } from './errors';

const cellText = (value: ExcelJS.CellValue): string => {
  if (value == null) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('result' in value && value.result != null) return cellText(value.result as ExcelJS.CellValue);
    if ('richText' in value) return value.richText.map((r) => r.text).join('').trim();
    return '';
  }
  return String(value).trim();
};

/** The first sheet of an uploaded .xlsx file as text. Nothing is stored. */
export async function receiveSheet(app: FastifyInstance, request: FastifyRequest): Promise<{ headers: string[]; rows: string[][] }> {
  const maxBytes = Math.floor(app.env.MAX_UPLOAD_MB * 1024 * 1024);
  const part = await request.file({ limits: { fileSize: maxBytes, files: 1 } });
  if (!part) throw invalid({ file: 'Choose a file to upload' });
  const buffer = await part.toBuffer();
  if (part.file.truncated) throw new AppError('payload_too_large', 'The upload is too large');
  // .xlsx is a zip: it must start with "PK".
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new AppError('unsupported_media_type', 'Upload an .xlsx file');

  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new AppError('unsupported_media_type', 'That file could not be read as an Excel workbook');
  }
  const sheet = book.worksheets[0];
  if (!sheet) throw invalid({ file: 'The workbook has no sheets' });

  const table: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let c = 1; c <= Math.min(sheet.columnCount, 60); c++) cells.push(cellText(row.getCell(c).value));
    if (cells.some((v) => v !== '')) table.push(cells);
  });
  const headers = table.shift();
  if (!headers) throw invalid({ file: 'The first sheet is empty' });
  if (table.length > MAX_IMPORT_ROWS) throw invalid({ file: `Import at most ${MAX_IMPORT_ROWS} rows at a time` });
  return { headers, rows: table };
}

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A workbook to fill in: the headers, example rows and a sheet of help. Base64 in JSON, so that the web app fetches it like everything else. */
export async function templateBook(name: string, headers: string[], examples: (string | number)[][], help: string[]): Promise<{ filename: string; contentType: string; base64: string }> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(name);
  sheet.addRow(headers).font = { bold: true };
  for (const row of examples) sheet.addRow(row);
  sheet.columns.forEach((c, i) => (c.width = Math.max(12, (headers[i]?.length ?? 10) + 4)));
  const notes = book.addWorksheet('How to fill this in');
  for (const line of help) notes.addRow([line]);
  notes.getColumn(1).width = 110;
  return { filename: `${name.toLowerCase()}-template.xlsx`, contentType: XLSX_TYPE, base64: Buffer.from(await book.xlsx.writeBuffer()).toString('base64') };
}
