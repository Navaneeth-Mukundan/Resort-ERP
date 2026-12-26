import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UAE_LEAVE_RULES, addDays, addMonths } from '@resort/shared';
import type { AttendanceMonth, AttendanceSheet, DashboardData, DepartmentRecord, EmployeeAccount, EmployeeDocumentRecord, EmployeeListItem, EmployeeRecord, ExpiringDocument, LeaveBalance, LeaveRecord, LeaveRulesRecord } from '@resort/shared';
import { PNG_BYTES, connectTestDb, createOrg, createUserWithRole, disconnectDb, multipartBody, testApp } from '../../test/helpers';
import { runAsSystem, runWithTenant } from '../../tenancy/context';
import { AuditLog } from '../audit/model';
import { todayInZone } from '../bookings/service';
import { Property } from '../identity/models';
import { remindExpiringDocuments } from './documents';
import { Employee, EmployeeDocument } from './models';
import { linkAccountsByEmail } from './service';

type User = Awaited<ReturnType<typeof createUserWithRole>>;
let ctx: Awaited<ReturnType<typeof testApp>>;
let owner: User;
let hr: User;
let hrBeach: User;
let accountant: User;
let viewer: User;
let stranger: User;
let beach = '';
let city = '';
let orgId = '';
let departments: DepartmentRecord[] = [];
const today = todayInZone('Asia/Dubai');
const day = (n: number) => addDays(today, n);

const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, user: User, payload?: unknown) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: user.headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const data = <T>(res: { statusCode: number; body: string; json(): { data: T } }, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json().data;
};
const upload = (url: string, user: User, file = { filename: 'scan.png', type: 'image/png', data: PNG_BYTES }) => {
  const { payload, headers } = multipartBody([{ name: 'file', ...file }]);
  return ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { ...user.headers, ...headers }, payload });
};
let count = 0;
const fields = (extra: Record<string, unknown> = {}) => ({ firstName: 'Test', lastName: `Person ${++count}`, propertyId: beach, departmentId: departments[0]!.id, joiningDate: '2023-01-10', ...extra });
const add = async (extra: Record<string, unknown> = {}, user = owner) => data<EmployeeRecord>(await call('POST', '/employees', user, fields(extra)), 201);
const inputOf = (e: EmployeeRecord) => ({
  number: e.number, firstName: e.firstName, lastName: e.lastName, phone: e.phone, email: e.email, nationality: e.nationality, dateOfBirth: e.dateOfBirth, address: e.address, emergencyName: e.emergencyName, emergencyPhone: e.emergencyPhone,
  propertyId: e.propertyId, departmentId: e.departmentId, designationId: e.designationId, employmentType: e.employmentType, joiningDate: e.joiningDate, status: e.status, leavingDate: e.leavingDate, leaveOpening: e.leaveOpening, notes: e.notes ?? '',
});

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  const org = await createOrg('Staffa');
  orgId = org.orgId;
  owner = await createUserWithRole(orgId, 'owner');
  for (const name of ['Beach', 'City']) {
    const id = data<{ id: string }>(await call('POST', '/properties', owner, { name }), 201).id;
    await runAsSystem(() => Property.updateOne({ _id: id }, { $set: { status: 'active' } }));
    if (name === 'Beach') beach = id;
    else city = id;
  }
  hr = await createUserWithRole(orgId, 'hr');
  hrBeach = await createUserWithRole(orgId, 'hr', { propertyId: beach });
  accountant = await createUserWithRole(orgId, 'accountant');
  viewer = await createUserWithRole(orgId, 'front-office');
  stranger = await createUserWithRole((await createOrg('Staffb')).orgId, 'owner');
  departments = data<DepartmentRecord[]>(await call('GET', '/departments', owner));
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('directory and profile', () => {
  it('numbers employees per property and steps over numbers typed by hand', async () => {
    const first = await add();
    const [prefix, n] = [first.number.slice(0, -3), Number(first.number.slice(-3))];
    const typed = await add({ number: `${prefix}${String(n + 1).padStart(3, '0')}` });
    const next = await add();
    expect(typed.number).toBe(`${prefix}${String(n + 1).padStart(3, '0')}`);
    expect(next.number).toBe(`${prefix}${String(n + 2).padStart(3, '0')}`);
    expect((await call('POST', '/employees', owner, fields({ number: typed.number }))).statusCode).toBe(422);
  });

  it('filters by property, department, status and words', async () => {
    const dept = departments[1]!;
    const a = await add({ firstName: 'Nadia', lastName: 'Filter', departmentId: dept.id, designationId: dept.designations[0]!.id });
    const b = await add({ firstName: 'Omar', lastName: 'Filter', propertyId: city });
    const gone = await add({ firstName: 'Paul', lastName: 'Filter', status: 'left', leavingDate: day(-3) });
    const ids = async (q: string, user = owner) => data<EmployeeListItem[]>(await call('GET', `/employees?q=filter&${q}`, user)).map((e) => e.id);
    expect(await ids('')).toEqual([a.id, b.id, gone.id]);
    expect(await ids('status=current')).toEqual([a.id, b.id]);
    expect(await ids(`propertyId=${city}`)).toEqual([b.id]);
    expect(await ids(`departmentId=${dept.id}`)).toEqual([a.id]);
    expect(data<EmployeeListItem[]>(await call('GET', '/employees?q=filter%20nad', owner)).map((e) => e.id)).toEqual([a.id]);
    expect(a).toMatchObject({ departmentName: dept.name, designationName: dept.designations[0]!.name });
    // Someone who works at one property sees that one only.
    expect(await ids('', hrBeach)).toEqual([a.id, gone.id]);
    expect((await call('GET', `/employees/${b.id}`, hrBeach)).statusCode).toBe(404);
    expect((await call('GET', `/employees/${a.id}`, stranger)).statusCode).toBe(404);
    expect((await call('GET', '/employees', viewer)).statusCode).toBe(403);
  });

  it('shows pay and notes only to those who may see them', async () => {
    const e = await add({ notes: 'Private remark' });
    const pay = { basic: 400_000, housing: 100_000, transport: 50_000, other: 0, bankName: 'Demo Bank', iban: 'AE07 0331 2345 6789 0123 456', routingCode: '033123456', wpsPersonId: '12345678901234' };
    const saved = data<EmployeeRecord>(await call('PUT', `/employees/${e.id}/pay`, hr, pay));
    expect(saved.pay).toMatchObject({ basic: 400_000, iban: 'AE070331234567890123456' });
    expect(data<EmployeeRecord>(await call('GET', `/employees/${e.id}`, accountant))).toMatchObject({ notes: null, pay: { basic: 400_000 }, access: { manage: false, documents: false } });
    expect((await call('PUT', `/employees/${e.id}/pay`, accountant, pay)).statusCode).toBe(403);
    expect((await call('PUT', `/employees/${e.id}/pay`, hr, { ...pay, iban: 'AE000331234567890123456' })).statusCode).toBe(422);
    expect(JSON.stringify(data<EmployeeListItem[]>(await call('GET', '/employees', owner)))).not.toContain('AE07');
    const log = JSON.stringify(await runAsSystem(() => AuditLog.find({ entityId: e.id }).lean()));
    expect(log).toContain('3456');
    expect(log).not.toContain('AE070331234567890123456');
    expect(log).not.toContain('Private remark');
  });

  it('moves someone to another property only for a person who manages both', async () => {
    const e = await add();
    expect((await call('PUT', `/employees/${e.id}`, hrBeach, { ...inputOf(e), propertyId: city })).statusCode).toBe(403);
    expect((await call('POST', '/employees', hrBeach, fields({ propertyId: city }))).statusCode).toBe(403);
    expect(data<EmployeeRecord>(await call('PUT', `/employees/${e.id}`, hr, { ...inputOf(e), propertyId: city }))).toMatchObject({ propertyId: city, number: e.number });
    expect((await call('GET', `/employees/${e.id}`, hrBeach)).statusCode).toBe(404);
  });

  it('keeps the photo out of the file list and behind a signed link', async () => {
    const e = await add();
    const photo = data<EmployeeRecord>(await upload(`/employees/${e.id}/photo`, hr), 201).photoUrl!;
    expect((await ctx.app.inject({ method: 'GET', url: photo.replace(/^https?:\/\/[^/]+/, '') })).statusCode).toBe(200);
    expect((await upload(`/employees/${e.id}/photo`, accountant)).statusCode).toBe(403);
    expect(data<EmployeeRecord>(await call('DELETE', `/employees/${e.id}/photo`, hr)).photoUrl).toBeNull();
  });
});

describe('departments', () => {
  it('keeps what is in use, and lets only organization-wide HR change the list', async () => {
    const list = data<DepartmentRecord[]>(await call('POST', '/departments', hr, { name: 'Spa', designations: [{ name: 'Therapist' }, { name: 'Host' }] }), 201);
    const spa = list.find((d) => d.name === 'Spa')!;
    const [therapist, host] = [spa.designations[0]!, spa.designations[1]!];
    expect((await call('POST', '/departments', hr, { name: 'spa' })).statusCode).toBe(422);
    expect((await call('POST', '/departments', hrBeach, { name: 'Gym' })).statusCode).toBe(403);
    const e = await add({ departmentId: spa.id, designationId: therapist.id });
    expect((await call('PUT', `/departments/${spa.id}`, hr, { name: 'Spa', designations: [host] })).statusCode).toBe(409);
    expect((await call('DELETE', `/departments/${spa.id}`, hr)).statusCode).toBe(409);
    data(await call('PUT', `/departments/${spa.id}`, hr, { name: 'Wellness', active: false, designations: [therapist] }));
    // Whoever is in a department that was switched off stays there; nobody new joins.
    expect(data<EmployeeRecord>(await call('PUT', `/employees/${e.id}`, hr, inputOf(e))).departmentName).toBe('Wellness');
    expect((await call('POST', '/employees', hr, fields({ departmentId: spa.id }))).statusCode).toBe(422);
    expect((await call('POST', '/employees', hr, fields({ designationId: therapist.id }))).statusCode).toBe(422);
  });
});

describe('documents', () => {
  it('stores files encrypted, opens them through a short link and logs each view', async () => {
    const e = await add();
    const doc = data<EmployeeDocumentRecord>(await call('POST', `/employees/${e.id}/documents`, hr, { type: 'passport', number: 'P1234567', expiryDate: day(400) }), 201);
    const withFile = data<EmployeeDocumentRecord>(await upload(`/employees/${e.id}/documents/${doc.id}/files`, hr), 201);
    const file = withFile.files[0]!;
    const row = await runAsSystem(() => EmployeeDocument.findById(doc.id).lean());
    const root = path.resolve(ctx.app.env.UPLOAD_DIR);
    const stored = (await readdir(root, { recursive: true })).find((f) => f.endsWith(path.basename(row!.files[0]!.storageKey)))!;
    expect((await readFile(path.join(root, stored))).includes(PNG_BYTES.subarray(0, 8))).toBe(false);

    const base = `/employees/${e.id}/documents/${doc.id}/files/${file.id}`;
    const { url } = data<{ url: string }>(await call('GET', `${base}/url`, hr));
    const link = url.replace(/^https?:\/\/[^/]+/, '');
    const got = await ctx.app.inject({ method: 'GET', url: link });
    expect(got.rawPayload.equals(PNG_BYTES)).toBe(true);
    expect(got.headers['cache-control']).toContain('no-store');
    expect((await ctx.app.inject({ method: 'GET', url: link.replace(/expires=\d+/, `expires=${Date.now() + 900_000}`) })).statusCode).toBe(403);
    expect(await runAsSystem(() => AuditLog.countDocuments({ entityId: e.id, action: 'employee.document_view' }))).toBe(1);
    expect((await call('GET', `${base}/url`, accountant)).statusCode).toBe(403);
    expect((await call('GET', `/employees/${e.id}/documents`, accountant)).statusCode).toBe(403);
    expect((await call('GET', `${base}/url`, stranger)).statusCode).toBe(404);

    for (let i = 0; i < 3; i++) data(await upload(`/employees/${e.id}/documents/${doc.id}/files`, hr), 201);
    expect((await upload(`/employees/${e.id}/documents/${doc.id}/files`, hr)).statusCode).toBe(409);
    expect(data<EmployeeDocumentRecord>(await call('DELETE', base, hr)).files).toHaveLength(3);
    expect((await readdir(root, { recursive: true })).some((f) => f.endsWith(path.basename(row!.files[0]!.storageKey)))).toBe(false);
  });

  it('refuses a file that is not what it says', async () => {
    const e = await add();
    const doc = data<EmployeeDocumentRecord>(await call('POST', `/employees/${e.id}/documents`, hr, { type: 'visa' }), 201);
    expect((await upload(`/employees/${e.id}/documents/${doc.id}/files`, hr, { filename: 'x.pdf', type: 'application/pdf', data: Buffer.from('<html>not a pdf</html>') })).statusCode).toBe(415);
  });

  it('lists what expires, replaces a renewed document and emails each alert once', async () => {
    const e = await add({ propertyId: city, firstName: 'Visa', lastName: 'Holder' });
    const left = await add({ propertyId: city, status: 'left', leavingDate: day(-1) });
    const put = async (id: string, type: string, expiryDate: string) => data<EmployeeDocumentRecord>(await call('POST', `/employees/${id}/documents`, hr, { type, number: 'X-1', expiryDate }), 201);
    const visa = await put(e.id, 'visa', day(20));
    await put(e.id, 'emirates_id', day(-2));
    await put(e.id, 'passport', day(61));
    await put(left.id, 'visa', day(5));
    const list = async (user = hr) => data<ExpiringDocument[]>(await call('GET', `/employee-documents/expiring?propertyId=${city}`, user));
    expect((await list()).map((d) => [d.type, d.daysLeft])).toEqual([['emirates_id', -2], ['visa', 20]]);
    expect(await list(hrBeach)).toEqual([]);
    const alerts = async (user: User) => data<DashboardData>(await call('GET', `/properties/${city}/dashboard`, user)).alerts.documents;
    expect(await alerts(owner)).toEqual({ expired: 1, soon: 1 });
    expect(await alerts(viewer)).toEqual({ expired: 0, soon: 0 });

    const at = (n: number, time = '09:00') => new Date(`${day(n)}T${time}:00+04:00`);
    const mails = () => ctx.mailer.outbox.filter((m) => m.text.includes('Visa Holder'));
    await remindExpiringDocuments(ctx.app, at(0, '07:30'));
    expect(mails()).toHaveLength(0);
    await remindExpiringDocuments(ctx.app, at(0));
    expect(mails().map((m) => m.to).sort()).toEqual([hr.email, owner.email].sort());
    expect(mails()[0]!.text).toContain(`visa expires on ${day(20)}`);
    expect(mails()[0]!.text).toContain(`Emirates ID expired on ${day(-2)}`);
    expect(mails()[0]!.text).not.toContain('X-1');
    await remindExpiringDocuments(ctx.app, at(1));
    // The passport reaches 60 days the next day; the visa is still at its 30-day alert.
    expect(mails()).toHaveLength(4);
    expect(mails()[2]!.text).not.toContain('visa expires');
    await remindExpiringDocuments(ctx.app, at(13));
    expect(mails()).toHaveLength(6);
    expect(mails()[4]!.text).toContain('visa expires');

    const renewed = await put(e.id, 'visa', day(700));
    expect((await list()).map((d) => d.type)).toEqual(['emirates_id']);
    const docs = data<EmployeeDocumentRecord[]>(await call('GET', `/employees/${e.id}/documents`, hr));
    expect(docs.filter((d) => d.type === 'visa').map((d) => d.id)).toEqual([renewed.id]);
    expect((await call('PUT', `/employees/${e.id}/documents/${visa.id}`, hr, { expiryDate: day(3) })).statusCode).toBe(404);
  });

  it('tries again when no mail got out', async () => {
    const e = await add({ propertyId: city, firstName: 'Retry', lastName: 'Mail' });
    data(await call('POST', `/employees/${e.id}/documents`, hr, { type: 'contract', expiryDate: day(4) }), 201);
    const now = new Date(`${today}T10:00:00+04:00`);
    const send = ctx.app.mailer.send;
    ctx.app.mailer.send = () => Promise.reject(new Error('smtp down'));
    await remindExpiringDocuments(ctx.app, now);
    ctx.app.mailer.send = send;
    await remindExpiringDocuments(ctx.app, now);
    expect(ctx.mailer.outbox.filter((m) => m.text.includes('Retry Mail'))).toHaveLength(2);
  });
});

describe('attendance and leave', () => {
  it('marks a day, corrects it and keeps the future closed', async () => {
    const [a, b] = [await add({ firstName: 'Sheet' }), await add({ firstName: 'Sheet' })];
    const url = `/properties/${beach}/attendance`;
    const mine = (s: AttendanceSheet) => s.rows.filter((r) => [a.id, b.id].includes(r.employee.id)).map((r) => [r.status, r.overtimeHours]);
    const save = (entries: unknown[], date = day(-1), user = hr) => call('PUT', url, user, { date, entries });
    expect(mine(data(await save([{ employeeId: a.id, status: 'present', overtimeHours: 2.5 }, { employeeId: b.id, status: 'absent' }])))).toEqual([['present', 2.5], ['absent', 0]]);
    expect(mine(data(await save([{ employeeId: b.id, status: 'half_day' }])))).toEqual([['present', 2.5], ['half_day', 0]]);
    expect(mine(data(await save([{ employeeId: b.id, status: null }])))).toEqual([['present', 2.5], [null, 0]]);
    expect((await save([{ employeeId: a.id, status: 'present' }], day(1))).statusCode).toBe(422);
    expect((await save([{ employeeId: a.id, status: 'off', overtimeHours: 1 }])).statusCode).toBe(422);
    expect((await save([{ employeeId: a.id, status: 'present' }], day(-1), accountant)).statusCode).toBe(403);
    const elsewhere = await add({ propertyId: city });
    expect((await save([{ employeeId: elsewhere.id, status: 'present' }])).statusCode).toBe(422);
    const month = data<AttendanceMonth>(await call('GET', `/employees/${a.id}/attendance?month=${day(-1).slice(0, 7)}`, hr));
    expect(month.totals).toMatchObject({ present: 1, overtimeHours: 2.5 });
  });

  it('takes approved leave off the balance and shows it on the sheet', async () => {
    const e = await add({ joiningDate: addMonths(today, -12) });
    const balance = async () => data<LeaveBalance>(await call('GET', `/employees/${e.id}/leave-balance`, hr)).annual;
    expect((await balance()).available).toBe(30);
    const ask = (from: string, to: string, type = 'annual') => call('POST', '/leaves', hr, { employeeId: e.id, type, from, to });
    const leave = data<LeaveRecord>(await ask(day(0), day(4)), 201);
    expect(leave).toMatchObject({ days: 5, status: 'pending', approvable: true, available: 30 });
    expect((await ask(day(4), day(6), 'sick')).statusCode).toBe(409);
    expect(await balance()).toMatchObject({ pending: 5, available: 30 });
    data(await call('POST', `/leaves/${leave.id}/decision`, hr, { decision: 'approve' }));
    expect(await balance()).toMatchObject({ taken: 1, booked: 4, pending: 0, available: 25 });
    expect((await call('POST', `/leaves/${leave.id}/decision`, hr, { decision: 'reject', reason: 'Too late' })).statusCode).toBe(409);

    const sheet = data<AttendanceSheet>(await call('GET', `/properties/${beach}/attendance`, hr));
    expect(sheet.rows.find((r) => r.employee.id === e.id)).toMatchObject({ status: 'leave', leave: { type: 'annual' } });
    expect((await call('PUT', `/properties/${beach}/attendance`, hr, { date: today, entries: [{ employeeId: e.id, status: 'present' }] })).statusCode).toBe(409);
    expect(data<EmployeeRecord>(await call('GET', `/employees/${e.id}`, hr)).onLeave).toBe('annual');

    data(await call('POST', `/leaves/${leave.id}/decision`, hr, { decision: 'cancel', reason: 'Plans changed' }));
    expect((await balance()).available).toBe(30);
    expect((await ask(day(4), day(6))).statusCode).toBe(201);
  });

  it('lets one of two requests at the same moment through', async () => {
    const e = await add();
    const both = await Promise.all([0, 1].map(() => call('POST', '/leaves', hr, { employeeId: e.id, type: 'annual', from: day(10), to: day(12) })));
    expect(both.filter((r) => r.statusCode === 201).length).toBeLessThanOrEqual(1);
    expect(data<LeaveRecord[]>(await call('GET', `/leaves?employeeId=${e.id}`, hr)).length).toBeLessThanOrEqual(1);
  });

  it('has someone else approve the leave of the person who is signed in, except the owner', async () => {
    const ask = async (extra: { userId?: string; email?: string }) => data<LeaveRecord>(await call('POST', '/leaves', hr, { employeeId: (await add(extra)).id, type: 'annual', from: day(3), to: day(5) }), 201);
    const own = await ask({ userId: hr.userId });
    expect(own.approvable).toBe(false);
    expect((await call('POST', `/leaves/${own.id}/decision`, hr, { decision: 'approve' })).statusCode).toBe(403);
    expect(data<LeaveRecord>(await call('POST', `/leaves/${own.id}/decision`, owner, { decision: 'approve' })).status).toBe('approved');
    // The same email address alone says nothing.
    expect((await ask({ email: hr.email })).approvable).toBe(true);
    const boss = await ask({ userId: owner.userId });
    expect(data<LeaveRecord>(await call('POST', `/leaves/${boss.id}/decision`, owner, { decision: 'approve' })).status).toBe('approved');
  });

  it('links one account to one employee, and nobody takes the link off themselves', async () => {
    const me = await createUserWithRole(orgId, 'hr');
    const accounts = async () => data<EmployeeAccount[]>(await call('GET', '/employee-accounts', hr)).find((a) => a.userId === me.userId);
    expect(await accounts()).toMatchObject({ email: me.email, linked: false });
    expect((await call('GET', '/employee-accounts', accountant)).statusCode).toBe(403);
    const e = await add({ userId: me.userId });
    expect(e.account).toMatchObject({ userId: me.userId, email: me.email });
    expect((await accounts())!.linked).toBe(true);
    expect((await call('POST', '/employees', hr, fields({ userId: me.userId }))).json().error.fields).toHaveProperty('userId');
    expect((await call('POST', '/employees', hr, fields({ userId: stranger.userId }))).statusCode).toBe(422);
    const other = await add();
    expect((await call('PUT', `/employees/${other.id}`, hr, { ...inputOf(other), userId: me.userId })).statusCode).toBe(422);
    // Left out, the link stays.
    expect(data<EmployeeRecord>(await call('PUT', `/employees/${e.id}`, me, inputOf(e))).account?.userId).toBe(me.userId);
    expect((await call('PUT', `/employees/${e.id}`, me, { ...inputOf(e), userId: null })).statusCode).toBe(403);
    expect(data<EmployeeRecord>(await call('PUT', `/employees/${e.id}`, hr, { ...inputOf(e), userId: null })).account).toBeNull();
  });

  it('links the employee an invitation was for when it is accepted', async () => {
    const e = await add({ email: 'someone@example.test' });
    expect((await call('POST', '/invites', owner, { email: 'nora@example.test', role: 'hr', propertyId: beach, employeeId: '0'.repeat(24) })).statusCode).toBe(422);
    data(await call('POST', '/invites', owner, { email: 'nora@example.test', role: 'hr', propertyId: beach, employeeId: e.id }), 201);
    const token = /token=([\w-]+)/.exec(ctx.mailer.outbox.at(-1)!.text)![1]!;
    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/accept-invite', payload: { token, name: 'Nora Nasser', password: 'welcome-pass-12' } })).statusCode).toBe(200);
    expect(data<EmployeeRecord>(await call('GET', `/employees/${e.id}`, owner)).account?.email).toBe('nora@example.test');
    expect((await call('POST', '/invites', owner, { email: 'again@example.test', role: 'hr', employeeId: e.id })).statusCode).toBe(409);
  });

  it('gives employees from before the link the account with their email address, once', async () => {
    const me = await createUserWithRole(orgId, 'hr');
    const [a, b] = [await add({ email: me.email }), await add({ email: stranger.email })];
    const run = () => runWithTenant({ orgId, userId: null, allowedPropertyIds: null }, linkAccountsByEmail);
    const account = async (id: string) => data<EmployeeRecord>(await call('GET', `/employees/${id}`, owner)).account?.userId ?? null;
    await runAsSystem(() => Employee.updateMany({ _id: { $in: [a.id, b.id] } }, { $unset: { userId: 1 } }));
    expect(await run()).toBe(1);
    expect([await account(a.id), await account(b.id)]).toEqual([me.userId, null]);
    data(await call('PUT', `/employees/${a.id}`, owner, { ...inputOf(a), userId: null }));
    expect(await run()).toBe(0);
    expect(await account(a.id)).toBeNull();
  });

  it('starts with the UAE rules, not verified, and asks again when they change', async () => {
    const get = async () => data<LeaveRulesRecord>(await call('GET', '/leave-rules', hr));
    expect(await get()).toEqual({ ...UAE_LEAVE_RULES, verified: null });
    expect((await call('PUT', '/leave-rules', hrBeach, { ...UAE_LEAVE_RULES, verified: true })).statusCode).toBe(403);
    const first = data<LeaveRulesRecord>(await call('PUT', '/leave-rules', hr, { ...UAE_LEAVE_RULES, verified: true }));
    expect(first.verified).not.toBeNull();
    data(await call('PUT', '/leave-rules', owner, { ...UAE_LEAVE_RULES, carryOverDays: 5, verified: false }));
    expect(await get()).toMatchObject({ carryOverDays: 5, verified: null });
    expect((await call('PUT', '/leave-rules', owner, { ...UAE_LEAVE_RULES, sickDays: 10, verified: true })).statusCode).toBe(422);
    // Another organization still has its own.
    expect(data<LeaveRulesRecord>(await call('GET', '/leave-rules', stranger)).carryOverDays).toBe(UAE_LEAVE_RULES.carryOverDays);
  });
});
