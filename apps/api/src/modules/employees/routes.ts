import { Types } from 'mongoose';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  EMPLOYEE_STATUSES,
  LEAVE_STATUSES,
  LEAVE_TYPES,
  decideLeaveSchema,
  departmentSchema,
  employeeDocumentSchema,
  employeePaySchema,
  employeeSchema,
  leaveRequestSchema,
  leaveRulesSchema,
  monthOf,
  monthSchema,
  saveAttendanceSchema,
  updateEmployeeDocumentSchema,
} from '@resort/shared';
import type { Permission } from '@resort/shared';
import { hasPermission, resolveAccess } from '../../auth/access';
import { ok } from '../../core/envelope';
import { conflict, forbidden, notFound } from '../../core/errors';
import { parseListQuery } from '../../core/list';
import { requireOrgContext, runAsSystem } from '../../tenancy/context';
import { scopeOf } from '../bookings/routes';
import { todayInZone } from '../bookings/service';
import { isViewLink, receiveEncrypted, sendDecrypted, signViewLink } from '../files/encrypted';
import { FileDoc } from '../files/model';
import { receiveUpload } from '../files/upload';
import { createIdCrypto } from '../guests/crypto';
import { attendanceMonth, attendanceSheet, saveAttendance } from './attendance';
import { addDocument, addFile, assertRoom, expiringDocuments, findFile, listDocuments, loadDocument, removeDocument, removeFile, updateDocument } from './documents';
import { balanceOf, decideLeave, findLeaves, leaveRules, loadLeave, requestLeave, saveLeaveRules, toLeaves } from './leave';
import { Employee, EmployeeDocument } from './models';
import type { EmployeeDocumentDoc } from './models';
import { audit, createDepartment, createEmployee, deleteDepartment, departmentRecords, employeeAccounts, employeeFilter, loadEmployee, oid, toEmployee, toListItems, updateDepartment, updateEmployee, updatePay } from './service';
import type { Can, EmployeeRow } from './service';

type E = { Params: { id: string } };
type D = { Params: { id: string; docId: string } };
type F = { Params: { id: string; docId: string; fileId: string } };
type P = { Params: { propertyId: string } };

const staffQuery = z.object({
  propertyId: z.string().default(''),
  departmentId: z.string().default(''),
  status: z.enum(['', 'current', ...EMPLOYEE_STATUSES]).default(''),
  q: z.string().trim().max(100).default(''),
});
const leaveQuery = z.object({ propertyId: z.string().default(''), employeeId: z.string().default(''), type: z.enum(['', ...LEAVE_TYPES]).default(''), status: z.enum(['', ...LEAVE_STATUSES]).default('') });
const dayParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Staff: directory, profile, pay, documents (encrypted, every view logged) with expiry, attendance and leave. Employees
 * are listed over all the properties the caller has the permission at, so most routes have no property in the path.
 */
export function employeeRoutes(app: FastifyInstance): void {
  const idCrypto = createIdCrypto(app.env);
  const base = '/api/v1/employees';
  const one = `${base}/:id`;
  const view = { config: { permission: 'employees.view' as const } };
  const manage = { config: { permission: 'employees.manage' as const } };
  const papers = { config: { permission: 'employees.documents.view' as const } };

  const canOf = (request: FastifyRequest): Can => (permission: Permission, propertyId) => Boolean(request.auth && hasPermission(request.auth, permission, String(propertyId)));
  const orgId = () => new Types.ObjectId(requireOrgContext().orgId);
  const answer = async (request: FastifyRequest, row: EmployeeRow) => ok(await toEmployee(app, row, canOf(request)));
  /** Also needs this permission at the employee's property, next to the one of the route. */
  const also = (request: FastifyRequest, e: EmployeeRow, permission: Permission) => {
    if (!canOf(request)(permission, String(e.propertyId))) throw forbidden();
  };
  /** Departments and leave rules count for the whole organization, so someone limited to one property cannot change them. */
  const wholeOrg = (request: FastifyRequest) => {
    if (!request.auth || resolveAccess(request.auth, 'employees.manage').propertyIds !== null) throw forbidden();
  };

  // ---- Directory and profile ---------------------------------------------------------------------------------------

  app.get(base, view, async (request) => {
    const { page, pageSize, sort, ...query } = request.query as Record<string, unknown>;
    const parsed = parseListQuery({ page, pageSize, sort }, { sortable: ['firstName', 'number', 'joiningDate'], filterable: {}, defaultSort: 'firstName:asc' });
    const where = employeeFilter(staffQuery.parse(query));
    const [rows, total] = await Promise.all([Employee.find(where).collation({ locale: 'en' }).sort(parsed.sort).skip(parsed.skip).limit(parsed.pageSize).lean<EmployeeRow[]>(), Employee.countDocuments(where)]);
    return ok(await toListItems(app, rows, todayInZone('Asia/Dubai')), { page: parsed.page, pageSize: parsed.pageSize, total });
  });

  app.post(base, manage, async (request, reply) => {
    const row = await createEmployee(orgId(), employeeSchema.parse(request.body), canOf(request));
    return reply.status(201).send(await answer(request, row));
  });

  app.get('/api/v1/employee-accounts', manage, async (request) => ok(await employeeAccounts(orgId(), resolveAccess(request.auth!, 'employees.manage').propertyIds)));

  app.get<E>(one, view, async (request) => answer(request, await loadEmployee(request.params.id)));

  app.put<E>(one, manage, async (request) => answer(request, await updateEmployee(await loadEmployee(request.params.id), employeeSchema.parse(request.body), canOf(request))));

  app.put<E>(`${one}/pay`, manage, async (request) => {
    const before = await loadEmployee(request.params.id);
    also(request, before, 'payroll.view');
    return answer(request, await updatePay(before, employeePaySchema.parse(request.body)));
  });

  const setPhoto = async (before: EmployeeRow, photoFileId: Types.ObjectId | null): Promise<EmployeeRow> => {
    await Employee.updateOne({ _id: before._id }, { $set: { photoFileId } });
    if (before.photoFileId) await FileDoc.updateOne({ _id: before.photoFileId }, { $set: { deletedAt: new Date() } });
    await audit(before, 'photo', [{ field: 'photo', from: null, to: photoFileId ? 'changed' : 'removed' }]);
    return { ...before, photoFileId };
  };
  app.post<E>(`${one}/photo`, manage, async (request, reply) => {
    const before = await loadEmployee(request.params.id);
    const file = await receiveUpload(app, request, { propertyId: String(before.propertyId), mimeTypes: PHOTO_TYPES, restricted: true });
    return reply.status(201).send(await answer(request, await setPhoto(before, file._id)));
  });
  app.delete<E>(`${one}/photo`, manage, async (request) => answer(request, await setPhoto(await loadEmployee(request.params.id), null)));

  // ---- Documents ---------------------------------------------------------------------------------------------------

  app.get<E>(`${one}/documents`, papers, async (request) => ok(await listDocuments(await loadEmployee(request.params.id))));

  app.post<E>(`${one}/documents`, manage, async (request, reply) => {
    const e = await loadEmployee(request.params.id);
    also(request, e, 'employees.documents.view');
    return reply.status(201).send(ok(await addDocument(e, employeeDocumentSchema.parse(request.body))));
  });

  const openDocument = async (request: FastifyRequest<D> | FastifyRequest<F>) => {
    const e = await loadEmployee(request.params.id);
    also(request, e, 'employees.documents.view');
    return { e, d: await loadDocument(e, request.params.docId) };
  };
  app.put<D>(`${one}/documents/:docId`, manage, async (request) => {
    const { e, d } = await openDocument(request);
    return ok(await updateDocument(e, d, updateEmployeeDocumentSchema.parse(request.body)));
  });
  app.delete<D>(`${one}/documents/:docId`, manage, async (request) => {
    const { e, d } = await openDocument(request);
    await removeDocument(e, d);
    return ok({ deleted: true });
  });
  app.post<D>(`${one}/documents/:docId/files`, manage, async (request, reply) => {
    const { e, d } = await openDocument(request);
    assertRoom(d);
    const file = await receiveEncrypted(app, request, idCrypto);
    const saved = await addFile(e, d, file);
    if (!saved) {
      await app.storage.delete(file.storageKey);
      throw conflict('This document cannot take more files');
    }
    return reply.status(201).send(ok(saved));
  });
  app.delete<F>(`${one}/documents/:docId/files/:fileId`, manage, async (request) => {
    const { e, d } = await openDocument(request);
    return ok(await removeFile(app, e, d, request.params.fileId));
  });

  // Asking to see a file is what gets logged: one audit row per request, naming the person and the document.
  app.get<F>(`${one}/documents/:docId/files/:fileId/url`, papers, async (request) => {
    const { e, d } = await openDocument(request);
    const file = findFile(d, request.params.fileId);
    await audit(e, 'document_view', [{ field: 'document', from: null, to: `${d.type}: ${file.name}` }]);
    return ok(signViewLink(app, 'staffdoc', String(file._id), `/api/v1/employee-documents/${String(d._id)}/files/${String(file._id)}/download`, file.mimeType));
  });
  app.get<{ Params: { docId: string; fileId: string }; Querystring: { expires?: string; signature?: string } }>('/api/v1/employee-documents/:docId/files/:fileId/download', { config: { public: true } }, async (request, reply) => {
    const { docId, fileId } = request.params;
    if (!Types.ObjectId.isValid(docId) || !isViewLink(app, 'staffdoc', fileId, request.query)) throw forbidden('This link is invalid or has expired');
    const doc = await runAsSystem(() => EmployeeDocument.findById(docId).lean<EmployeeDocumentDoc>());
    const file = doc?.files.find((f) => String(f._id) === fileId);
    if (!file) throw notFound('File');
    return sendDecrypted(app, reply, idCrypto, file);
  });

  app.get('/api/v1/employee-documents/expiring', papers, async (request) => {
    const { propertyId } = z.object({ propertyId: z.string().default('') }).parse(request.query);
    return ok(await expiringDocuments(app, propertyId ? oid(propertyId, 'Property') : null, todayInZone('Asia/Dubai')));
  });

  // ---- Attendance --------------------------------------------------------------------------------------------------

  const sheet = '/api/v1/properties/:propertyId/attendance';
  app.get<P>(sheet, view, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const latest = property.day.calendarDay;
    return ok(await attendanceSheet(app, scope.propertyId, dayParam.parse((request.query as { date?: string }).date || undefined) ?? latest, latest));
  });
  app.put<P>(sheet, manage, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const body = saveAttendanceSchema.parse(request.body);
    await saveAttendance(scope.propertyId, body, property.day.calendarDay);
    return ok(await attendanceSheet(app, scope.propertyId, body.date, property.day.calendarDay));
  });
  app.get<E>(`${one}/attendance`, view, async (request) => {
    const e = await loadEmployee(request.params.id);
    const month = monthSchema.default(monthOf(todayInZone('Asia/Dubai'))).parse((request.query as { month?: string }).month || undefined);
    return ok(await attendanceMonth(e, month));
  });

  // ---- Leave -------------------------------------------------------------------------------------------------------

  app.get<E>(`${one}/leave-balance`, view, async (request) => ok(await balanceOf(await loadEmployee(request.params.id))));

  const today = () => todayInZone('Asia/Dubai');
  app.get('/api/v1/leaves', view, async (request) => {
    const { page, pageSize, sort, ...query } = request.query as Record<string, unknown>;
    const parsed = parseListQuery({ page, pageSize, sort }, { sortable: ['from', 'createdAt'], filterable: {}, defaultSort: 'from:desc' });
    const { rows, total, employees } = await findLeaves(leaveQuery.parse(query), { skip: parsed.skip, limit: parsed.pageSize, sort: parsed.sort });
    return ok(await toLeaves(app, rows, employees, today(), canOf(request)), { page: parsed.page, pageSize: parsed.pageSize, total });
  });
  app.post('/api/v1/leaves', manage, async (request, reply) => {
    const body = leaveRequestSchema.parse(request.body);
    const e = await loadEmployee(body.employeeId);
    const row = await requestLeave(e, body);
    return reply.status(201).send(ok((await toLeaves(app, [row], [e], today(), canOf(request)))[0]));
  });
  app.post<E>('/api/v1/leaves/:id/decision', manage, async (request) => {
    const body = decideLeaveSchema.parse(request.body);
    const { leave, employee } = await loadLeave(request.params.id);
    const row = await decideLeave(leave, employee, body, canOf(request));
    return ok((await toLeaves(app, [row], [employee], today(), canOf(request)))[0]);
  });

  // ---- Settings ----------------------------------------------------------------------------------------------------

  app.get('/api/v1/departments', view, async () => ok(await departmentRecords(orgId())));
  app.post('/api/v1/departments', manage, async (request, reply) => {
    wholeOrg(request);
    await createDepartment(departmentSchema.parse(request.body));
    return reply.status(201).send(ok(await departmentRecords(orgId())));
  });
  app.put<E>('/api/v1/departments/:id', manage, async (request) => {
    wholeOrg(request);
    await updateDepartment(orgId(), request.params.id, departmentSchema.parse(request.body));
    return ok(await departmentRecords(orgId()));
  });
  app.delete<E>('/api/v1/departments/:id', manage, async (request) => {
    wholeOrg(request);
    await deleteDepartment(orgId(), request.params.id);
    return ok(await departmentRecords(orgId()));
  });
  app.get('/api/v1/leave-rules', view, async () => ok(await leaveRules()));
  app.put('/api/v1/leave-rules', manage, async (request) => {
    wholeOrg(request);
    return ok(await saveLeaveRules(leaveRulesSchema.parse(request.body)));
  });
}
