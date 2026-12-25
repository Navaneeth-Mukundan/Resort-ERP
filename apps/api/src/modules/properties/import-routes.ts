import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import ExcelJS from 'exceljs';
import {
  MAX_IMPORT_ROWS,
  UNIT_FEATURES,
  importUnitsSchema,
  suggestMapping,
} from '@resort/shared';
import type { ImportField, ImportResult, ImportRowResult, ParsedSheet, UnitCategory, UnitFeature } from '@resort/shared';
import { AppError, invalid, notFound } from '../../core/errors';
import { ok } from '../../core/envelope';
import { writeAudit } from '../audit/service';
import { Property } from '../identity/models';
import { ImportJob, Unit, UnitType } from './models';

const HEADERS = ['Name', 'Type', 'Bedrooms', 'Bathrooms', 'Max adults', 'Max children', 'Beds', 'Floor', 'Size (m²)', 'Features', 'Notes'];
const EXAMPLES = [
  ['101', 'Deluxe Room', 0, 1, 2, 1, '1 king', 'Floor 1', 32, 'sea_view, balcony', ''],
  ['201', 'Marina Suite', 1, 1.5, 3, 1, '1 king, 1 sofa bed', 'Floor 2', 58, 'sea_view, living_room, bathtub', 'Corner suite'],
  ['V1', 'Pool Villa 2BR', 2, 2.5, 4, 2, '2 king', 'Beach row', 180, 'private_pool, kitchen, bbq', ''],
];

const cellText = (value: ExcelJS.CellValue): string => {
  if (value == null) return '';
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('result' in value && value.result != null) return String(value.result).trim();
    if ('richText' in value) return value.richText.map((r) => r.text).join('').trim();
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return '';
  }
  return String(value).trim();
};

const slug = (s: string): string => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const FEATURE_KEYS = new Set<string>(UNIT_FEATURES);

function guessCategory(typeName: string): UnitCategory {
  const n = typeName.toLowerCase();
  if (n.includes('villa')) return 'villa';
  if (n.includes('suite')) return 'suite';
  if (n.includes('apartment') || n.includes('flat')) return 'apartment';
  if (n.includes('room')) return 'room';
  return 'room';
}

function numberCell(raw: string, label: string, errors: string[], opts: { min?: number; max?: number; int?: boolean; half?: boolean }): number | undefined {
  if (raw === '') return undefined;
  const n = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(n)) {
    errors.push(`${label} must be a number`);
    return undefined;
  }
  if ((opts.min !== undefined && n < opts.min) || (opts.max !== undefined && n > opts.max)) {
    errors.push(`${label} must be between ${opts.min ?? 0} and ${opts.max ?? 'any'}`);
    return undefined;
  }
  if (opts.int && !Number.isInteger(n)) errors.push(`${label} must be a whole number`);
  if (opts.half && n * 2 !== Math.round(n * 2)) errors.push(`${label} must be a whole or half number`);
  return n;
}

/** Excel import for units: template, read the sheet, then validate (dry run) and import with the mapping the user chose. */
export function importRoutes(app: FastifyInstance): void {
  type P = { Params: { propertyId: string } };

  async function requireProperty(propertyId: string): Promise<Types.ObjectId> {
    if (!Types.ObjectId.isValid(propertyId) || propertyId.length !== 24 || !(await Property.exists({ _id: propertyId }))) throw notFound('Property');
    return new Types.ObjectId(propertyId);
  }

  // A small workbook with the columns we understand and three example rows. Returned as base64 JSON so
  // the web app's single API client can fetch it like everything else.
  app.get<P>('/api/v1/properties/:propertyId/units/import/template', { config: { permission: 'units.manage' } }, async (request) => {
    await requireProperty(request.params.propertyId);
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Units');
    sheet.addRow(HEADERS).font = { bold: true };
    for (const row of EXAMPLES) sheet.addRow(row);
    sheet.columns.forEach((c, i) => (c.width = Math.max(12, (HEADERS[i]?.length ?? 10) + 4)));
    const help = book.addWorksheet('How to fill this in');
    help.addRow(['Name and Type are required. Everything else is optional.']);
    help.addRow(['Type must match a unit type of this property, or tick "Create missing unit types" when importing.']);
    help.addRow([`Features (separate with commas): ${UNIT_FEATURES.join(', ')}`]);
    help.addRow(['Delete the three example rows before you import.']);
    help.getColumn(1).width = 110;
    const buffer = Buffer.from(await book.xlsx.writeBuffer());
    return ok({
      filename: 'units-template.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      base64: buffer.toString('base64'),
    });
  });

  // Reads the first sheet and hands the rows back; nothing is stored. The web app then asks for the mapping.
  app.post<P>('/api/v1/properties/:propertyId/units/import/parse', { config: { permission: 'units.manage' } }, async (request) => {
    await requireProperty(request.params.propertyId);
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
    const body: ParsedSheet = { headers, rows: table, suggested: suggestMapping(headers) };
    return ok(body);
  });

  // Validates every row. With dryRun it stops there; otherwise it creates the valid rows (all of them must be
  // valid unless skipInvalid is set).
  app.post<P>('/api/v1/properties/:propertyId/units/import', { config: { permission: 'units.manage' }, bodyLimit: 4 * 1024 * 1024 }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const body = importUnitsSchema.parse(request.body);
    if (body.mapping.name === undefined || body.mapping.type === undefined) throw invalid({ mapping: 'Map the Name and Type columns' });

    const [types, existingUnits] = await Promise.all([
      UnitType.find({ propertyId }).lean<{ _id: Types.ObjectId; name: string; category: UnitCategory; defaultOccupancy: number }[]>(),
      Unit.find({ propertyId }).select('name').lean<{ name: string }[]>(),
    ]);
    const typeByName = new Map(types.map((t) => [t.name.toLowerCase(), t]));
    const taken = new Set(existingUnits.map((u) => u.name.toLowerCase()));
    const seen = new Set<string>();
    const newTypes = new Map<string, string>(); // lower-case name -> display name

    const get = (row: string[], field: ImportField): string => {
      const index = body.mapping[field];
      return index === undefined ? '' : (row[index] ?? '').trim();
    };

    const results: ImportRowResult[] = [];
    const prepared: { row: number; doc: Record<string, unknown>; typeKey: string }[] = [];
    body.rows.forEach((cells, i) => {
      const errors: string[] = [];
      const name = get(cells, 'name');
      const typeName = get(cells, 'type');
      if (!name) errors.push('Name is required');
      else if (name.length > 60) errors.push('Name is longer than 60 characters');
      else if (taken.has(name.toLowerCase())) errors.push('A unit with this name already exists');
      else if (seen.has(name.toLowerCase())) errors.push('This name appears twice in the file');
      seen.add(name.toLowerCase());

      const typeKey = typeName.toLowerCase();
      if (!typeName) errors.push('Type is required');
      else if (!typeByName.has(typeKey)) {
        if (body.createMissingTypes) newTypes.set(typeKey, typeName);
        else errors.push(`Unit type "${typeName}" does not exist`);
      }

      const bedrooms = numberCell(get(cells, 'bedrooms'), 'Bedrooms', errors, { min: 0, max: 20, int: true });
      const bathrooms = numberCell(get(cells, 'bathrooms'), 'Bathrooms', errors, { min: 0, max: 20, half: true });
      const maxAdults = numberCell(get(cells, 'maxAdults'), 'Max adults', errors, { min: 1, max: 30, int: true });
      const maxChildren = numberCell(get(cells, 'maxChildren'), 'Max children', errors, { min: 0, max: 30, int: true });
      const sizeM2 = numberCell(get(cells, 'sizeM2'), 'Size', errors, { min: 0, max: 100_000 });
      const featuresRaw = get(cells, 'features');
      const features: UnitFeature[] = [];
      for (const part of featuresRaw.split(/[,;]+/).map(slug).filter(Boolean)) {
        if (FEATURE_KEYS.has(part)) features.push(part as UnitFeature);
        else errors.push(`Unknown feature "${part}"`);
      }
      const beds = get(cells, 'beds');
      const floor = get(cells, 'floor');
      const notes = get(cells, 'notes');
      if (beds.length > 120) errors.push('Beds is longer than 120 characters');
      if (floor.length > 40) errors.push('Floor is longer than 40 characters');
      if (notes.length > 1000) errors.push('Notes is longer than 1000 characters');

      results.push({ row: i + 1, ok: errors.length === 0, errors, name, type: typeName });
      if (errors.length === 0) {
        prepared.push({
          row: i + 1,
          typeKey,
          doc: {
            name,
            ...(bedrooms !== undefined ? { bedrooms } : {}),
            ...(bathrooms !== undefined ? { bathrooms } : {}),
            ...(maxAdults !== undefined ? { maxAdults } : {}),
            ...(maxChildren !== undefined ? { maxChildren } : {}),
            ...(sizeM2 !== undefined ? { sizeM2 } : {}),
            beds,
            floor,
            notes,
            features,
          },
        });
      }
    });

    const valid = prepared.length;
    const result: ImportResult = {
      dryRun: body.dryRun,
      total: body.rows.length,
      valid,
      invalid: body.rows.length - valid,
      imported: 0,
      createdTypes: [...newTypes.values()],
      rows: results,
    };
    if (body.dryRun) return ok(result);
    if (result.invalid > 0 && !body.skipInvalid) throw invalid({ rows: 'Fix the rows with errors, or choose to skip them' });
    if (valid === 0) throw invalid({ rows: 'There are no valid rows to import' });

    // Only types that valid rows need are created.
    const needed = new Set(prepared.map((p) => p.typeKey));
    const created: string[] = [];
    for (const [key, display] of newTypes) {
      if (!needed.has(key)) continue;
      const first = prepared.find((p) => p.typeKey === key);
      const category = guessCategory(display);
      const doc = await UnitType.create({
        propertyId,
        name: display,
        category,
        defaultOccupancy: Number(first?.doc.maxAdults ?? 2),
        baseRate: 0,
      });
      typeByName.set(key, { _id: doc._id, name: display, category, defaultOccupancy: doc.defaultOccupancy });
      created.push(display);
    }
    result.createdTypes = created;

    const docs = prepared.map((p) => {
      const type = typeByName.get(p.typeKey)!;
      return { maxAdults: type.defaultOccupancy, ...p.doc, propertyId, unitTypeId: type._id, category: type.category };
    });
    const inserted = await Unit.insertMany(docs);
    result.imported = inserted.length;

    await ImportJob.create({
      propertyId,
      type: 'units',
      status: 'done',
      total: result.total,
      imported: result.imported,
      invalid: result.invalid,
      errors: results.filter((r) => !r.ok).slice(0, 200).map((r) => ({ row: r.row, messages: r.errors })),
    });
    await writeAudit({
      action: 'unit.import',
      entity: 'unit',
      entityId: String(inserted[0]?._id),
      propertyId: String(propertyId),
      changes: [{ field: 'count', from: null, to: inserted.length }],
    });
    return ok(result);
  });
}
