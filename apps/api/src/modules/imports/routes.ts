import { Types } from 'mongoose';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { IMPORT_COLUMNS, IMPORT_KINDS, IMPORT_PERMISSIONS, runImportSchema, suggestColumns } from '@resort/shared';
import type { ImportKind, ImportOutcome, ImportSheet, Permission } from '@resort/shared';
import { hasPermission } from '../../auth/access';
import { ok } from '../../core/envelope';
import { AppError, forbidden, invalid, notFound } from '../../core/errors';
import { receiveSheet, templateBook } from '../../core/sheet';
import { writeAudit } from '../audit/service';
import { scopeOf } from '../bookings/routes';
import type { Can } from '../employees/service';
import { ImportJob } from '../properties/models';
import { IMPORTERS, SheetRow } from './importers';

/** Rows saved side by side: a long file stays quick without flooding the database. */
const AT_ONCE = 10;

const EXAMPLES: Record<ImportKind, (string | number)[][]> = {
  guests: [
    ['Aisha', 'Khan', 'Ms', 'aisha@example.com', '+971501234567', 'United Arab Emirates', 'Emirates ID', '784-1990-1234567-1', '2027-05-31', '1990-04-12', 'Abu Dhabi', '', 'no', 'returning', ''],
    ['Daniel', 'Weber', 'Mr', 'daniel@example.com', '+4915112345678', 'DE', 'Passport', 'C01X00T47', '2029-01-15', '1984-11-02', 'Munich', 'Weber GmbH', 'yes', 'business, late arrival', 'High floor'],
  ],
  employees: [
    ['', 'Priya', 'Nair', 'Front Office', 'Receptionist', '2024-02-01', 'Full time', 'Active', '', 'priya@example.com', '+971501112233', 'India', '1995-08-20', 'Abu Dhabi', 'Ravi Nair', '+919812345678', 4000, 1500, 500, 0, '', ''],
    ['S-044', 'Omar', 'Saleh', 'Maintenance', 'Technician', '2022-06-15', 'Full time', 'Left', '2025-03-31', '', '+971502223344', 'Egypt', '', '', '', '', '', '', '', '', '', ''],
  ],
  bookings: [
    ['OLD-1001', 'Aisha Khan', 'aisha@example.com', '+971501234567', 'AE', '2025-03-10', '2025-03-13', '101', 2, 0, 'Direct', 2520, 2520, 'Card', 'Checked out', ''],
    ['OLD-1002', 'Daniel Weber', 'daniel@example.com', '', 'DE', '2025-04-02', '2025-04-05', '101', 1, 0, 'Booking.com', 1890, 0, '', 'Cancelled', 'Cancelled in time'],
  ],
  expenses: [
    ['2025-03-05', 'Utilities', 1575, 75, 'yes', 'City Power', 'Bank transfer', '2025-03-10', 'March bill'],
    ['2025-03-07', 'Supplies', 210, 10, 'no', '', '', '', 'Not paid yet'],
  ],
};
const HELP: Record<ImportKind, string[]> = {
  guests: ['A guest whose email, ID number, or name and phone are already known is not imported again.'],
  employees: ['Without an employee number the next one of the property is given.', 'Salary and IBAN columns need access to salaries. Amounts are in AED per month.'],
  bookings: ['Only stays that are over: the departure is not after the open business day. One row per unit.', 'Total is the whole price in AED with all taxes and fees in it. Paid is how much of it was received.', 'Status: Checked out, Cancelled or No show. For the last two, what was paid counts as the fee.'],
  expenses: ['Amounts are in AED with the VAT in them. VAT is the part of the amount that is VAT.', 'A category in a group can be written as "Group: Category".', 'With a payment method the expense is paid; without one it is still to be paid.'],
};

/** Excel imports of guests, employees, past bookings and expenses: template, read the sheet, check (dry run), import. */
export function importDataRoutes(app: FastifyInstance): void {
  type P = { Params: { propertyId: string; kind: string } };
  const base = '/api/v1/properties/:propertyId/imports/:kind';
  // The permissions depend on the kind; `enter` checks them.
  const open = { config: { permission: 'properties.view' as const } };

  function enter(request: FastifyRequest<P>): { kind: ImportKind; can: Can } {
    const kind = IMPORT_KINDS.find((k) => k === request.params.kind);
    if (!kind) throw notFound('Import');
    const can: Can = (permission: Permission, propertyId) => Boolean(request.auth && hasPermission(request.auth, permission, String(propertyId)));
    if (!IMPORT_PERMISSIONS[kind].every((p) => can(p, request.params.propertyId))) throw forbidden();
    return { kind, can };
  }

  app.get<P>(`${base}/template`, open, async (request) => {
    const { kind } = enter(request);
    await scopeOf(request.params.propertyId);
    const columns = IMPORT_COLUMNS[kind];
    const required = columns.filter((c) => c.required).map((c) => c.header);
    const name = kind[0]!.toUpperCase() + kind.slice(1);
    return ok(await templateBook(name, columns.map((c) => c.header), EXAMPLES[kind], [`Needed: ${required.join(', ')}. Everything else is optional.`, 'Dates: 2025-03-15 or 15/03/2025 (the day first).', ...HELP[kind], 'Delete the example rows before you import.']));
  });

  app.post<P>(`${base}/parse`, open, async (request) => {
    const { kind } = enter(request);
    await scopeOf(request.params.propertyId);
    const sheet = await receiveSheet(app, request);
    const body: ImportSheet = { ...sheet, suggested: suggestColumns(kind, sheet.headers) };
    return ok(body);
  });

  app.post<P>(base, { ...open, bodyLimit: 8 * 1024 * 1024 }, async (request) => {
    const { kind, can } = enter(request);
    const { scope, property } = await scopeOf(request.params.propertyId);
    const body = runImportSchema.parse(request.body);
    const columns = IMPORT_COLUMNS[kind];
    if (Object.keys(body.mapping).some((k) => !columns.some((c) => c.key === k))) throw invalid({ mapping: 'Unknown column' });
    const unmapped = columns.filter((c) => c.required && body.mapping[c.key] === undefined);
    if (unmapped.length > 0) throw invalid({ mapping: `Choose the columns: ${unmapped.map((c) => c.header).join(', ')}` });

    const rows = body.rows.map((cells) => new SheetRow(kind, cells, body.mapping));
    for (const row of rows) for (const c of columns) if (c.required && !row.text(c.key)) row.fail(c.key, 'is missing');
    const checked = await IMPORTERS[kind]({ scope, property, can, createMissing: body.createMissing }, rows);

    const created = new Map<string, string>();
    checked.forEach((c, i) => {
      if (rows[i]!.errors.length === 0) for (const name of c.creates ?? []) if (!created.has(name.toLowerCase())) created.set(name.toLowerCase(), name);
    });
    const count = () => rows.filter((r) => r.errors.length === 0).length;
    const outcome = (imported: number): ImportOutcome => ({
      dryRun: body.dryRun,
      total: rows.length,
      valid: count(),
      invalid: rows.length - count(),
      imported,
      created: [...created.values()],
      rows: rows.map((r, i) => ({ row: i + 1, ok: r.errors.length === 0, errors: [...new Set(r.errors)], name: checked[i]!.name, detail: checked[i]!.detail })),
    });
    if (body.dryRun) return ok(outcome(0));
    if (count() < rows.length && !body.skipInvalid) throw invalid({ rows: 'Fix the rows with errors, or choose to skip them' });
    if (count() === 0) throw invalid({ rows: 'There are no valid rows to import' });

    const valid = rows.flatMap((row, i) => (row.errors.length === 0 ? [{ row, save: checked[i]!.save }] : []));
    let imported = 0;
    for (let i = 0; i < valid.length; i += AT_ONCE) {
      await Promise.all(
        valid.slice(i, i + AT_ONCE).map(async ({ row, save }) => {
          try {
            await save();
            imported += 1;
          } catch (e) {
            // The rows before it are saved, so one that fails now is reported and does not stop the rest.
            if (!(e instanceof AppError)) request.log.error({ err: e }, 'An import row could not be saved');
            row.errors.push(e instanceof AppError ? (Object.values(e.fields ?? {})[0] ?? e.message) : 'This row could not be saved');
          }
        }),
      );
    }
    const result = outcome(imported);
    const job = await ImportJob.create({
      propertyId: scope.propertyId,
      type: kind,
      status: imported > 0 ? 'done' : 'failed',
      total: result.total,
      imported,
      invalid: result.invalid,
      errors: result.rows.filter((r) => !r.ok).slice(0, 200).map((r) => ({ row: r.row, messages: r.errors })),
    });
    await writeAudit({ action: `${kind}.import`, entity: 'import', entityId: String(new Types.ObjectId(job._id)), propertyId: String(scope.propertyId), changes: [{ field: 'count', from: null, to: imported }] });
    return ok(result);
  });
}
