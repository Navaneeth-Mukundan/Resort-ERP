import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { DEFAULT_TIMEZONE } from '@resort/shared';
import { hasPermission } from '../../auth/access';
import { forbidden } from '../../core/errors';
import { XLSX_TYPE } from '../../core/sheet';
import { requireOrgContext } from '../../tenancy/context';
import { withDeleted } from '../../tenancy/plugin';
import { writeAudit } from '../audit/service';
import { Folio, Invoice } from '../billing/models';
import type { InvoiceDoc, FolioDoc } from '../billing/models';
import { Booking } from '../bookings/models';
import { todayInZone } from '../bookings/service';
import type { BookingRow } from '../bookings/service';
import { Employee, Leave } from '../employees/models';
import type { LeaveDoc } from '../employees/models';
import { loadDepartments } from '../employees/service';
import type { EmployeeRow } from '../employees/service';
import { Expense, ExpenseCategory, Vendor } from '../expenses/models';
import type { VendorDoc } from '../expenses/models';
import type { CategoryRow, ExpenseRow } from '../expenses/service';
import { Guest } from '../guests/models';
import type { GuestDoc } from '../guests/models';
import { maskIdNumber } from '../guests/service';
import { Property } from '../identity/models';
import type { PropertyDoc } from '../identity/models';
import { RatePlan, Unit, UnitType } from '../properties/models';
import type { RatePlanDoc, UnitDoc, UnitTypeDoc } from '../properties/models';

type Row<T> = T & { _id: unknown };
type Cell = string | number | Date | null;
/** Header, value, and `money` for fils that are written as AED. */
type Column<T> = [string, (row: T) => Cell | undefined | boolean, 'money'?];

const day = (d: string | null | undefined): Date | null => (d ? new Date(`${d}T00:00:00Z`) : null);

/** Everything the company keeps in Resort OS as one workbook, one sheet per kind of record. */
export function exportRoutes(app: FastifyInstance): void {
  app.get('/api/v1/export', { config: { permission: 'org.manage' } }, async (request, reply) => {
    // The whole company, so not for somebody who manages only some of its properties.
    if (!request.auth || !hasPermission(request.auth, 'org.manage') || requireOrgContext().allowedPropertyIds !== null) throw forbidden();
    const [properties, types, units, plans, guests, employees, departments, categories, vendors] = await Promise.all([
      Property.find({ orgId: requireOrgContext().orgId }).lean<Row<PropertyDoc>[]>(),
      withDeleted(UnitType.find({})).lean<Row<UnitTypeDoc>[]>(),
      withDeleted(Unit.find({})).lean<Row<UnitDoc>[]>(),
      withDeleted(RatePlan.find({})).lean<Row<RatePlanDoc>[]>(),
      withDeleted(Guest.find({})).lean<Row<GuestDoc>[]>(),
      withDeleted(Employee.find({})).lean<EmployeeRow[]>(),
      loadDepartments(),
      ExpenseCategory.find({}).lean<CategoryRow[]>(),
      Vendor.find({}).lean<Row<VendorDoc>[]>(),
    ]);
    const index = <T extends { _id: unknown }>(rows: T[]) => new Map(rows.map((r) => [String(r._id), r]));
    const maps = { property: index(properties), type: index(types), unit: index(units), plan: index(plans), guest: index(guests), employee: index(employees), department: index(departments), category: index(categories), vendor: index(vendors) };
    const at = (r: { propertyId?: unknown }) => maps.property.get(String(r.propertyId))?.name ?? '';
    const guestName = (id: unknown) => {
      const g = maps.guest.get(String(id));
      return g ? `${g.firstName} ${g.lastName}` : '';
    };
    const employeeName = (id: unknown) => {
      const e = maps.employee.get(String(id));
      return e ? `${e.firstName} ${e.lastName}` : '';
    };
    const live = <T extends { _id: unknown }>(rows: T[]) => rows.filter((r) => !(r as { deletedAt?: Date | null }).deletedAt);

    const today = todayInZone(DEFAULT_TIMEZONE);
    await writeAudit({ action: 'organization.export', entity: 'organization', entityId: requireOrgContext().orgId, changes: [{ field: 'day', from: null, to: today }] });

    // Written to the answer row by row, and bookings are read with a cursor, so a big company does not fill the memory.
    reply.hijack();
    // `hijack` skips the hooks that would write these, so they are passed on.
    for (const [name, value] of Object.entries(reply.getHeaders())) if (value !== undefined) reply.raw.setHeader(name, value);
    reply.raw.setHeader('content-type', XLSX_TYPE);
    reply.raw.setHeader('content-disposition', `attachment; filename="resort-os-export-${today}.xlsx"`);
    reply.raw.setHeader('cache-control', 'private, no-store');
    const book = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: reply.raw, useStyles: true });

    const open = <T>(name: string, columns: Column<T>[]) => {
      const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
      sheet.columns = columns.map(([header, , money]) => ({ header, width: Math.max(14, header.length + 3), style: money ? { numFmt: '#,##0.00' } : {} }));
      sheet.getRow(1).font = { bold: true };
      sheet.getRow(1).commit();
      return {
        add: (row: T) =>
          sheet
            .addRow(
              columns.map(([, read, money]) => {
                const v = read(row);
                return v === undefined ? null : typeof v === 'boolean' ? (v ? 'yes' : 'no') : money && typeof v === 'number' ? v / 100 : v;
              }),
            )
            .commit(),
        close: () => sheet.commit(),
      };
    };
    const write = async <T>(name: string, rows: Iterable<T> | AsyncIterable<T>, columns: Column<T>[]) => {
      const sheet = open(name, columns);
      for await (const row of rows) sheet.add(row);
      sheet.close();
    };

    try {
      await write('Properties', properties, [['Name', (p) => p.name], ['Code', (p) => p.code], ['Address', (p) => [p.address?.line1, p.address?.line2, p.address?.city].filter(Boolean).join(', ')], ['Phone', (p) => p.contact?.phone], ['Email', (p) => p.contact?.email], ['TRN', (p) => p.taxProfile?.trn], ['Check-in', (p) => p.checkInTime], ['Check-out', (p) => p.checkOutTime]]);
      await write('Unit types', live(types), [['Property', at], ['Name', (t) => t.name], ['Category', (t) => t.category], ['Usual guests', (t) => t.defaultOccupancy], ['Base rate', (t) => t.baseRate, 'money']]);
      await write('Units', live(units), [['Property', at], ['Name', (u) => u.name], ['Type', (u) => maps.type.get(String(u.unitTypeId))?.name], ['Bedrooms', (u) => u.bedrooms], ['Bathrooms', (u) => u.bathrooms], ['Max adults', (u) => u.maxAdults], ['Max children', (u) => u.maxChildren], ['Beds', (u) => u.beds], ['Floor', (u) => u.floor], ['Size (m²)', (u) => u.sizeM2], ['Features', (u) => u.features?.join(', ')], ['Active', (u) => u.active !== false], ['Notes', (u) => u.notes]]);
      await write('Rate plans', live(plans), [['Property', at], ['Name', (p) => p.name], ['Unit type', (p) => maps.type.get(String(p.unitTypeId))?.name], ['Meals', (p) => p.mealPlan], ['Rate', (p) => p.baseRate, 'money'], ['Weekend rate', (p) => p.weekendRate, 'money'], ['Minimum nights', (p) => p.minStay], ['Cancellation', (p) => p.cancellation?.policy], ['Active', (p) => p.active]]);
      await write('Guests', live(guests), [
        ['First name', (g) => g.firstName], ['Last name', (g) => g.lastName], ['Title', (g) => g.title], ['Email', (g) => g.email], ['Phone', (g) => g.phone], ['Nationality', (g) => g.nationality], ['ID type', (g) => g.idType],
        ['ID number', (g) => maskIdNumber(g.idNumber ?? '')], ['ID expiry', (g) => day(g.idExpiry)], ['Date of birth', (g) => day(g.dateOfBirth)], ['Address', (g) => g.address], ['Company', (g) => g.company], ['VIP', (g) => g.vip],
        ['Tags', (g) => g.tags?.join(', ')], ['Preferences', (g) => g.preferences], ['Notes', (g) => g.notes], ['Marketing consent', (g) => g.marketingConsent], ['Blacklisted', (g) => g.blacklisted], ['Stays', (g) => g.stayCount], ['Total spend', (g) => g.totalSpend, 'money'],
      ]);

      const bookingSheet = open<BookingRow>('Bookings', [
        ['Property', at], ['Booking', (b) => b.confirmationNo], ['Status', (b) => b.status], ['Source', (b) => b.source], ['Guest', (b) => guestName(b.guestId)], ['Arrival', (b) => day(b.arrival)], ['Departure', (b) => day(b.departure)], ['Nights', (b) => b.nights],
        ['Units', (b) => b.units.map((u) => maps.unit.get(String(u.unitId))?.name ?? '').join(', ')], ['Unit types', (b) => b.units.map((u) => maps.type.get(String(u.unitTypeId))?.name ?? '').join(', ')], ['Rate plans', (b) => b.units.map((u) => u.planSnapshot?.name ?? maps.plan.get(String(u.ratePlanId))?.name ?? '').filter(Boolean).join(', ')],
        ['Adults', (b) => b.adults], ['Children', (b) => b.children], ['Rooms', (b) => b.pricing.accommodationTotal, 'money'], ['Extras', (b) => b.pricing.extrasTotal, 'money'], ['Discount', (b) => b.pricing.discount?.amount ?? 0, 'money'],
        ['Taxes and fees', (b) => b.pricing.taxes.reduce((s, t) => s + t.amount, 0), 'money'], ['Total', (b) => b.total, 'money'], ['Paid', (b) => b.paid, 'money'], ['Balance', (b) => b.balance, 'money'], ['Cancellation fee', (b) => b.cancellation?.penalty, 'money'], ['Cancellation reason', (b) => b.cancellation?.reason],
        ['Special requests', (b) => b.specialRequests], ['Notes', (b) => b.notes], ['Booked at', (b) => b.createdAt],
      ]);
      for await (const b of Booking.find({}).sort({ arrival: 1 }).lean<BookingRow[]>().cursor()) bookingSheet.add(b as unknown as BookingRow);
      bookingSheet.close();

      const paymentSheet = open<{ propertyId?: unknown; no: string; guest: string; p: BookingRow['payments'][number] }>('Payments', [
        ['Property', at], ['Booking or bill', (x) => x.no], ['Guest', (x) => x.guest], ['Received at', (x) => x.p.at], ['Kind', (x) => x.p.kind], ['Amount', (x) => (x.p.kind === 'refund' ? -Math.abs(x.p.amount) : x.p.amount), 'money'], ['Method', (x) => x.p.method], ['Reference', (x) => x.p.reference], ['By', (x) => x.p.by], ['Reason', (x) => x.p.reason],
      ]);
      for await (const b of Booking.find({ 'payments.0': { $exists: true } }).select('propertyId confirmationNo guestId payments').lean<BookingRow[]>().cursor() as AsyncIterable<unknown>) {
        const row = b as BookingRow;
        for (const p of row.payments) paymentSheet.add({ propertyId: row.propertyId, no: row.confirmationNo, guest: guestName(row.guestId), p });
      }
      for await (const f of Folio.find({ 'payments.0': { $exists: true } }).lean<FolioDoc[]>().cursor() as AsyncIterable<unknown>) {
        const row = f as FolioDoc;
        for (const p of row.payments) paymentSheet.add({ propertyId: row.propertyId, no: row.number, guest: row.name, p });
      }
      paymentSheet.close();

      await write('Invoices', Invoice.find({}).sort({ issueDate: 1 }).lean<InvoiceDoc[]>().cursor() as unknown as AsyncIterable<InvoiceDoc>, [
        ['Property', at], ['Number', (i) => i.number], ['Kind', (i) => (i.type === 'credit_note' ? 'credit note' : 'invoice')], ['Issued', (i) => day(i.issueDate)], ['Due', (i) => day(i.dueDate)], ['Booking or bill', (i) => i.folioNumber], ['Customer', (i) => i.customer?.name], ['Customer TRN', (i) => i.customer?.trn], ['Net', (i) => i.net, 'money'], ['VAT', (i) => i.vat, 'money'], ['Total', (i) => i.total, 'money'], ['Corrects', (i) => i.invoiceNumber], ['Reason', (i) => i.reason],
      ]);
      await write('Expenses', Expense.find({}).sort({ date: 1 }).lean<ExpenseRow[]>().cursor() as unknown as AsyncIterable<ExpenseRow>, [
        ['Property', at], ['Number', (e) => e.number], ['Date', (e) => day(e.date)], ['Category', (e) => maps.category.get(String(e.categoryId))?.name], ['Vendor', (e) => maps.vendor.get(String(e.vendorId))?.name], ['Amount', (e) => e.amount, 'money'], ['VAT', (e) => e.vat, 'money'], ['VAT recoverable', (e) => e.vatRecoverable], ['Paid', (e) => e.paid], ['Method', (e) => e.method], ['Paid on', (e) => day(e.paidOn)], ['Status', (e) => e.status], ['Submitted by', (e) => e.submittedBy], ['Decided by', (e) => e.decidedBy], ['Notes', (e) => e.notes],
      ]);
      await write('Vendors', live(vendors), [['Property', at], ['Name', (v) => v.name], ['TRN', (v) => v.trn], ['Contact', (v) => v.contactName], ['Phone', (v) => v.phone], ['Email', (v) => v.email], ['Bank', (v) => v.bankName], ['Account name', (v) => v.accountName], ['IBAN', (v) => v.iban]]);
      await write('Employees', live(employees), [
        ['Property', at], ['Number', (e) => e.number], ['First name', (e) => e.firstName], ['Last name', (e) => e.lastName], ['Department', (e) => maps.department.get(String(e.departmentId))?.name], ['Designation', (e) => maps.department.get(String(e.departmentId))?.designations.find((d) => String(d._id) === String(e.designationId))?.name],
        ['Employment type', (e) => e.employmentType], ['Status', (e) => e.status], ['Joined', (e) => day(e.joiningDate)], ['Last day', (e) => day(e.leavingDate)], ['Email', (e) => e.email], ['Phone', (e) => e.phone], ['Nationality', (e) => e.nationality], ['Date of birth', (e) => day(e.dateOfBirth)], ['Address', (e) => e.address], ['Emergency contact', (e) => e.emergencyName], ['Emergency phone', (e) => e.emergencyPhone],
        ['Basic salary', (e) => e.pay?.basic, 'money'], ['Housing', (e) => e.pay?.housing, 'money'], ['Transport', (e) => e.pay?.transport, 'money'], ['Other', (e) => e.pay?.other, 'money'], ['Bank', (e) => e.pay?.bankName], ['IBAN', (e) => e.pay?.iban], ['Notes', (e) => e.notes],
      ]);
      await write('Leave', Leave.find({}).sort({ from: 1 }).lean<LeaveDoc[]>().cursor() as unknown as AsyncIterable<LeaveDoc>, [['Employee', (l) => employeeName(l.employeeId)], ['Type', (l) => l.type], ['From', (l) => day(l.from)], ['To', (l) => day(l.to)], ['Status', (l) => l.status], ['Reason', (l) => l.reason], ['Decided by', (l) => l.decidedBy]]);
      await book.commit();
    } catch (e) {
      // Half a file must not look like a whole one: the connection is cut, and the browser reports a failed download.
      request.log.error({ err: e }, 'The export failed');
      reply.raw.destroy();
    }
  });
}
