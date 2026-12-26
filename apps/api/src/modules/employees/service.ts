import { Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { DEFAULT_DEPARTMENTS } from '@resort/shared';
import type { DepartmentInput, DepartmentRecord, EmployeeAccount, EmployeeBrief, EmployeeListItem, EmployeePay, EmployeeRecord, LeaveType, Permission , employeeSchema } from '@resort/shared';
import { conflict, forbidden, invalid, notFound } from '../../core/errors';
import { requireOrgContext, runAsSystem } from '../../tenancy/context';
import { diffChanges, writeAudit } from '../audit/service';
import type { AuditChange } from '../audit/model';
import { isDuplicateKey, loadProperty, nextSequence, todayInZone } from '../bookings/service';
import { signFileUrl } from '../files/signing';
import { Membership, Property, User } from '../identity/models';
import { Department, Employee, Leave } from './models';
import type { DepartmentDoc, EmployeeDoc, LeaveDoc } from './models';

export type Row<T> = T & { _id: Types.ObjectId };
export type EmployeeRow = Row<EmployeeDoc>;
type DepartmentRow = Row<DepartmentDoc>;

/** What the caller may do at a property. */
export type Can = (permission: Permission, propertyId: Types.ObjectId | string) => boolean;

export const oid = (id: string, what: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) throw notFound(what);
  return new Types.ObjectId(id);
};
export const audit = (e: EmployeeRow, action: string, changes: AuditChange[]): Promise<void> => writeAudit({ action: `employee.${action}`, entity: 'employee', entityId: String(e._id), propertyId: String(e.propertyId), changes });

/** The calendar day at the property an employee works at. */
export const todayFor = async (propertyId: Types.ObjectId): Promise<string> => {
  const p = await Property.findOne({ _id: propertyId }).select('timezone').lean<{ timezone?: string }>();
  return todayInZone(p?.timezone || 'Asia/Dubai');
};
export const isEmployed = (e: Pick<EmployeeDoc, 'joiningDate' | 'leavingDate'>, day: string): boolean => e.joiningDate <= day && (!e.leavingDate || day <= e.leavingDate);

// ---------------------------------------------------------------------------
// Departments and designations
// ---------------------------------------------------------------------------

/** The organization's departments by name. One without any gets the standard list. */
export async function loadDepartments(): Promise<DepartmentRow[]> {
  const find = () => Department.find({}).collation({ locale: 'en' }).sort({ name: 1 }).lean<DepartmentRow[]>();
  const rows = await find();
  if (rows.length > 0) return rows;
  try {
    await Department.insertMany(DEFAULT_DEPARTMENTS.map((d) => ({ name: d.name, designations: d.designations.map((name) => ({ name })) })));
  } catch (e) {
    // Two first visits at once: the other one is writing the same list.
    if (!isDuplicateKey(e)) throw e;
  }
  return find();
}

/** Counted without looking at the caller's properties: a department in use anywhere cannot go. */
const usedIn = async (orgId: Types.ObjectId, field: 'departmentId' | 'designationId') =>
  new Map((await runAsSystem(() => Employee.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { orgId } }, { $group: { _id: `$${field}`, n: { $sum: 1 } } }]))).map((r) => [String(r._id), r.n]));

export async function departmentRecords(orgId: Types.ObjectId): Promise<DepartmentRecord[]> {
  const [rows, used] = await Promise.all([loadDepartments(), usedIn(orgId, 'departmentId')]);
  return rows.map((d) => ({ id: String(d._id), name: d.name, active: d.active, designations: d.designations.map((x) => ({ id: String(x._id), name: x.name, active: x.active })), employees: used.get(String(d._id)) ?? 0 }));
}

const nameTaken = (e: unknown): never => {
  if (isDuplicateKey(e)) throw invalid({ name: 'This name is already used' });
  throw e;
};
const auditDepartment = (id: Types.ObjectId, action: string, changes: AuditChange[]) => writeAudit({ action: `department.${action}`, entity: 'department', entityId: String(id), changes });

export async function createDepartment(input: Required<DepartmentInput>): Promise<void> {
  await loadDepartments(); // the standard list comes first
  const row = await Department.create({ ...input, designations: input.designations.map(({ name, active }) => ({ name, active: active ?? true })) }).catch(nameTaken);
  await auditDepartment(row._id, 'create', [{ field: 'name', from: null, to: input.name }]);
}

export async function updateDepartment(orgId: Types.ObjectId, id: string, input: Required<DepartmentInput>): Promise<void> {
  const before = await Department.findOne({ _id: oid(id, 'Department') }).lean<DepartmentRow>();
  if (!before) throw notFound('Department');
  const kept = new Set(input.designations.flatMap((d) => (d.id ? [d.id] : [])));
  const known = new Set(before.designations.map((d) => String(d._id)));
  if ([...kept].some((x) => !known.has(x))) throw invalid({ designations: 'One of these designations no longer exists' });
  const used = await usedIn(orgId, 'designationId');
  if ([...known].some((x) => !kept.has(x) && used.has(x))) throw conflict('Employees have this designation. Switch it off instead.');
  const designations = input.designations.map((d) => ({ _id: d.id ? new Types.ObjectId(d.id) : new Types.ObjectId(), name: d.name, active: d.active ?? true }));
  await Department.updateOne({ _id: before._id }, { $set: { name: input.name, active: input.active, designations } }).catch(nameTaken);
  const plain = (d: Pick<DepartmentDoc, 'name' | 'active' | 'designations'>) => ({ name: d.name, active: d.active, designations: d.designations.map((x) => (x.active ? x.name : `${x.name} (off)`)) });
  await auditDepartment(before._id, 'update', diffChanges(plain(before), plain({ name: input.name, active: input.active, designations })));
}

export async function deleteDepartment(orgId: Types.ObjectId, id: string): Promise<void> {
  const row = await Department.findOne({ _id: oid(id, 'Department') }).lean<DepartmentRow>();
  if (!row) throw notFound('Department');
  if ((await usedIn(orgId, 'departmentId')).has(String(row._id))) throw conflict('Employees are in this department. Switch it off instead.');
  await Department.deleteOne({ _id: row._id });
  await auditDepartment(row._id, 'delete', [{ field: 'name', from: row.name, to: null }]);
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/** Turns employees into the short form other lists show. */
export async function briefer(app: FastifyInstance): Promise<(e: EmployeeRow) => EmployeeBrief> {
  const departments = new Map((await loadDepartments()).map((d) => [String(d._id), d]));
  return (e) => {
    const department = departments.get(String(e.departmentId));
    return {
      id: String(e._id),
      number: e.number,
      name: `${e.firstName} ${e.lastName}`,
      photoUrl: e.photoFileId ? signFileUrl(app, String(e.photoFileId)).url : null,
      propertyId: String(e.propertyId),
      departmentName: department?.name ?? '',
      designationName: department?.designations.find((d) => String(d._id) === String(e.designationId))?.name ?? '',
    };
  };
}

/** The approved leave of these employees that covers a day. */
export async function leaveOn(ids: Types.ObjectId[], day: string): Promise<Map<string, Row<LeaveDoc>>> {
  const rows = await Leave.find({ employeeId: { $in: ids }, status: 'approved', from: { $lte: day }, to: { $gte: day } }).lean<Row<LeaveDoc>[]>();
  return new Map(rows.map((l) => [String(l.employeeId), l]));
}

export async function toListItems(app: FastifyInstance, rows: EmployeeRow[], today: string): Promise<EmployeeListItem[]> {
  const [brief, leaves] = await Promise.all([briefer(app), leaveOn(rows.map((r) => r._id), today)]);
  return rows.map((e) => ({
    ...brief(e),
    phone: e.phone,
    email: e.email,
    nationality: e.nationality,
    employmentType: e.employmentType,
    joiningDate: e.joiningDate,
    leavingDate: e.leavingDate,
    status: e.status,
    onLeave: e.status === 'left' ? null : ((leaves.get(String(e._id))?.type as LeaveType | undefined) ?? null),
  }));
}

const payOf = ({ basic, housing, transport, other, bankName, iban, routingCode, wpsPersonId }: EmployeePay): EmployeePay => ({ basic, housing, transport, other, bankName, iban, routingCode, wpsPersonId });

export async function toEmployee(app: FastifyInstance, e: EmployeeRow, can: Can): Promise<EmployeeRecord> {
  const at = String(e.propertyId);
  const manage = can('employees.manage', at);
  const [[item], user] = await Promise.all([toListItems(app, [e], await todayFor(e.propertyId!)), e.userId ? User.findById(e.userId).select('name email').lean<{ name: string; email: string }>() : null]);
  return {
    ...item!,
    account: user ? { userId: String(e.userId), name: user.name, email: user.email } : null,
    firstName: e.firstName,
    lastName: e.lastName,
    departmentId: String(e.departmentId),
    designationId: e.designationId ? String(e.designationId) : null,
    dateOfBirth: e.dateOfBirth,
    address: e.address,
    emergencyName: e.emergencyName,
    emergencyPhone: e.emergencyPhone,
    leaveOpening: e.leaveOpening ? { date: e.leaveOpening.date, days: e.leaveOpening.days } : null,
    notes: manage ? e.notes : null,
    pay: can('payroll.view', at) ? payOf(e.pay) : null,
    access: { manage, documents: can('employees.documents.view', at) },
  };
}

/** An employee at a property where the caller has the permission of the route; anybody else looks like a missing one. */
export async function loadEmployee(id: string): Promise<EmployeeRow> {
  const row = await Employee.findOne({ _id: oid(id, 'Employee') }).lean<EmployeeRow>();
  if (!row) throw notFound('Employee');
  return row;
}

// ---------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------

export interface EmployeeQuery {
  propertyId: string;
  departmentId: string;
  /** `current`: everybody who has not left. */
  status: '' | 'current' | EmployeeDoc['status'];
  q: string;
}
export function employeeFilter(query: EmployeeQuery): QueryFilter<EmployeeDoc> {
  const and: Record<string, unknown>[] = [{}];
  if (query.propertyId) and.push({ propertyId: oid(query.propertyId, 'Property') });
  if (query.departmentId) and.push({ departmentId: oid(query.departmentId, 'Department') });
  if (query.status) and.push({ status: query.status === 'current' ? { $ne: 'left' } : query.status });
  for (const word of query.q.split(/\s+/).filter(Boolean).slice(0, 5)) {
    const rx = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    and.push({ $or: [{ firstName: rx }, { lastName: rx }, { number: rx }, { phone: rx }, { email: rx }] });
  }
  return { $and: and } as QueryFilter<EmployeeDoc>;
}

type Checked = ReturnType<typeof employeeSchema.parse>;

/** Everyone who can sign in at these properties (null: the whole organization), to link an employee with. */
export async function employeeAccounts(orgId: Types.ObjectId, propertyIds: string[] | null): Promise<EmployeeAccount[]> {
  const ids = await Membership.distinct('userId', propertyIds ? { propertyId: { $in: [null, ...propertyIds.map((p) => new Types.ObjectId(p))] } } : {});
  // An account can be taken by an employee at a property the caller does not see.
  const [users, linked] = await Promise.all([
    User.find({ _id: { $in: ids }, status: 'active' }).select('name email').collation({ locale: 'en' }).sort({ name: 1 }).lean<Row<{ name: string; email: string }>[]>(),
    runAsSystem(() => Employee.distinct('userId', { orgId, userId: { $in: ids } })),
  ]);
  const taken = new Set(linked.map(String));
  return users.map((u) => ({ userId: String(u._id), name: u.name, email: u.email, linked: taken.has(String(u._id)) }));
}

/**
 * One time, for employees from before accounts were linked by id: the email address decided who someone was, so whoever
 * signs in with it gets the link. Rows that have the field (also when it was cleared by hand) are left alone.
 */
export async function linkAccountsByEmail(): Promise<number> {
  const rows = await Employee.find({ userId: { $exists: false } }).select('email').lean<{ _id: Types.ObjectId; email: string }[]>();
  let linked = 0;
  for (const e of rows) {
    const user = e.email ? await User.findOne({ email: e.email }).select('_id').lean<{ _id: Types.ObjectId }>() : null;
    const free = user && (await Membership.exists({ userId: user._id })) && !(await Employee.exists({ userId: user._id }));
    await Employee.updateOne({ _id: e._id }, { $set: { userId: free ? user._id : null } });
    if (free) linked += 1;
  }
  return linked;
}

/** The checks that need the database. `before`: the employee being changed. */
async function resolve(input: Checked, can: Can, before?: EmployeeRow) {
  if (!can('employees.manage', input.propertyId)) throw forbidden();
  const property = await loadProperty(new Types.ObjectId(input.propertyId));
  const departments = await loadDepartments();
  const department = departments.find((d) => String(d._id) === input.departmentId);
  const designation = department?.designations.find((d) => String(d._id) === input.designationId);
  const problems: Record<string, string> = {};
  // One that was switched off stays on the employees who have it.
  if (!department || (!department.active && String(before?.departmentId) !== input.departmentId)) problems.departmentId = 'Choose a department';
  else if (input.designationId && (!designation || (!designation.active && String(before?.designationId) !== input.designationId))) problems.designationId = 'Choose a designation of this department';
  if (input.leaveOpening && input.leaveOpening.date > property.day.calendarDay) problems.leaveOpening = 'This day is still to come';
  const linked = before?.userId ? String(before.userId) : null;
  if (input.userId !== undefined && input.userId !== linked) {
    // Otherwise HR could take the link off and approve their own leave.
    if (linked && linked === requireOrgContext().userId && !can('org.manage', input.propertyId)) throw forbidden('Another person has to change the account you are linked with');
    if (input.userId && !(await Membership.exists({ userId: new Types.ObjectId(input.userId) }))) problems.userId = 'Choose someone who can sign in here';
  }
  if (Object.keys(problems).length > 0) throw invalid(problems);
  const { propertyId, number, userId, ...rest } = input;
  return { property, propertyId: new Types.ObjectId(propertyId), number, values: { ...rest, departmentId: department!._id, designationId: designation?._id ?? null, ...(userId === undefined ? {} : { userId: userId ? new Types.ObjectId(userId) : null }) } };
}
const accountTaken = (e: unknown): boolean => Boolean((e as { keyPattern?: Record<string, number> }).keyPattern?.userId);
const accountInUse = () => invalid({ userId: 'Another employee has this account' });
const numberTaken = (): never => {
  throw invalid({ number: 'Another employee has this number' });
};

export async function createEmployee(orgId: Types.ObjectId, input: Checked, can: Can): Promise<EmployeeRow> {
  const { property, propertyId, number, values } = await resolve(input, can);
  const scope = { orgId, propertyId };
  for (let attempt = 0; ; attempt++) {
    // A number typed by hand can be ahead of the counter: the next free one is taken.
    const next = number || `${property.code}-S-${String(await nextSequence(scope, 'employee')).padStart(3, '0')}`;
    try {
      const row = (await Employee.create({ ...scope, ...values, number: next })).toObject() as unknown as EmployeeRow;
      await audit(row, 'create', [{ field: 'number', from: null, to: next }, { field: 'name', from: null, to: `${row.firstName} ${row.lastName}` }]);
      return row;
    } catch (e) {
      if (!isDuplicateKey(e)) throw e;
      if (accountTaken(e)) throw accountInUse();
      if (number || attempt >= 50) numberTaken();
    }
  }
}

const AUDITED = ['number', 'firstName', 'lastName', 'phone', 'email', 'nationality', 'dateOfBirth', 'address', 'emergencyName', 'emergencyPhone', 'propertyId', 'departmentId', 'designationId', 'employmentType', 'joiningDate', 'status', 'leavingDate', 'leaveOpening', 'userId'] as const;

export async function updateEmployee(before: EmployeeRow, input: Checked, can: Can): Promise<EmployeeRow> {
  const { propertyId, number, values } = await resolve(input, can, before);
  const set = { ...values, number: number || before.number };
  await Employee.updateOne({ _id: before._id }, { $set: set }).catch((e: unknown) => (!isDuplicateKey(e) ? Promise.reject(e) : accountTaken(e) ? Promise.reject(accountInUse()) : numberTaken()));
  if (String(propertyId) !== String(before.propertyId)) {
    // A transfer. The tenancy layer never lets a row change property, so this one write goes around it: the caller
    // manages employees at both properties, which was checked above and when the employee was loaded.
    await runAsSystem(() => Employee.updateOne({ _id: before._id, orgId: before.orgId }, { $set: { propertyId } }, { overwriteImmutable: true }));
  }
  const row = await loadEmployee(String(before._id));
  const plain = (e: EmployeeRow) => ({ ...e, userId: e.userId ? String(e.userId) : null, propertyId: String(e.propertyId), departmentId: String(e.departmentId), designationId: e.designationId ? String(e.designationId) : null, leaveOpening: e.leaveOpening ? `${e.leaveOpening.days} on ${e.leaveOpening.date}` : null });
  await audit(row, 'update', [...diffChanges(plain(before), plain(row), AUDITED), ...(before.notes === row.notes ? [] : [{ field: 'notes', from: null, to: 'changed' }])]);
  return row;
}

const lastFour = (value: string) => (value ? `•••• ${value.slice(-4)}` : '');
export async function updatePay(before: EmployeeRow, pay: EmployeePay): Promise<EmployeeRow> {
  await Employee.updateOne({ _id: before._id }, { $set: { pay } });
  // The trace says that the account changed and to which one, without spreading full numbers.
  const plain = (p: EmployeePay) => ({ ...payOf(p), iban: lastFour(p.iban), wpsPersonId: lastFour(p.wpsPersonId) });
  await audit(before, 'pay', diffChanges(plain(before.pay), plain(pay)));
  return { ...before, pay };
}
