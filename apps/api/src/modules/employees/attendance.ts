import type { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { ATTENDANCE_STATUSES, daysOfMonth } from '@resort/shared';
import type { AttendanceDay, AttendanceMonth, AttendanceSheet, AttendanceStatus, SaveAttendanceInput } from '@resort/shared';
import { conflict, invalid } from '../../core/errors';
import { writeAudit } from '../audit/service';
import { isDuplicateKey } from '../bookings/service';
import { Attendance, Employee, Leave } from './models';
import type { AttendanceDoc, LeaveDoc } from './models';
import { briefer, isEmployed, leaveOn } from './service';
import type { EmployeeRow, Row } from './service';

/** The people employed at the property on a day, by name. */
async function staffOn(propertyId: Types.ObjectId, day: string): Promise<EmployeeRow[]> {
  const rows = await Employee.find({ propertyId, joiningDate: { $lte: day } }).collation({ locale: 'en' }).sort({ firstName: 1, lastName: 1 }).lean<EmployeeRow[]>();
  return rows.filter((e) => isEmployed(e, day));
}

export async function attendanceSheet(app: FastifyInstance, propertyId: Types.ObjectId, date: string, latest: string): Promise<AttendanceSheet> {
  const staff = await staffOn(propertyId, date);
  const ids = staff.map((e) => e._id);
  const [marks, leaves, brief] = await Promise.all([Attendance.find({ employeeId: { $in: ids }, date }).lean<AttendanceDoc[]>(), leaveOn(ids, date), briefer(app)]);
  const byId = new Map(marks.map((m) => [String(m.employeeId), m]));
  return {
    date,
    latest,
    rows: staff.map((e) => {
      const [mark, leave] = [byId.get(String(e._id)), leaves.get(String(e._id))];
      return { employee: brief(e), status: leave ? 'leave' : (mark?.status ?? null), overtimeHours: leave ? 0 : (mark?.overtimeHours ?? 0), leave: leave ? { type: leave.type, from: leave.from, to: leave.to } : null };
    }),
  };
}

/** Saves marks of one day. Rows that are not sent stay as they are. */
export async function saveAttendance(propertyId: Types.ObjectId, { date, entries }: SaveAttendanceInput, latest: string): Promise<void> {
  if (date > latest) throw invalid({ date: 'This day is still to come' });
  const staff = new Map((await staffOn(propertyId, date)).map((e) => [String(e._id), e]));
  if (entries.some((r) => !staff.has(r.employeeId))) throw invalid({ entries: 'Someone on this sheet does not work here on this day' });
  const people = entries.map((r) => ({ ...r, overtimeHours: r.overtimeHours ?? 0, employee: staff.get(r.employeeId)! }));
  const ids = people.map((r) => r.employee._id);
  if ((await leaveOn(ids, date)).size > 0) throw conflict('Someone on this sheet is on approved leave on this day');
  const before = new Map((await Attendance.find({ employeeId: { $in: ids }, date }).lean<Row<AttendanceDoc>[]>()).map((m) => [String(m.employeeId), m]));
  const changed = people.filter((r) => {
    const was = before.get(r.employeeId);
    return r.status !== (was?.status ?? null) || r.overtimeHours !== (was?.overtimeHours ?? 0);
  });
  if (changed.length === 0) return;
  const removed = changed.filter((r) => r.status === null).map((r) => r.employee._id);
  const added = changed.filter((r) => r.status !== null && !before.has(r.employeeId));
  const updated = changed.filter((r) => r.status !== null && before.has(r.employeeId));
  try {
    await Promise.all([
      removed.length > 0 ? Attendance.deleteMany({ employeeId: { $in: removed }, date }) : null,
      added.length > 0 ? Attendance.insertMany(added.map((r) => ({ employeeId: r.employee._id, date, status: r.status, overtimeHours: r.overtimeHours }))) : null,
      ...updated.map((r) => Attendance.updateOne({ employeeId: r.employee._id, date }, { $set: { status: r.status!, overtimeHours: r.overtimeHours } })),
    ]);
  } catch (e) {
    if (isDuplicateKey(e)) throw conflict('Someone else is marking this day. Look at the sheet again.');
    throw e;
  }
  const say = (status: AttendanceStatus | null | undefined, hours: number | undefined) => (status ? (hours ? `${status}, ${hours} h overtime` : status) : null);
  await writeAudit({
    action: 'attendance.save',
    entity: 'attendance',
    entityId: String(propertyId),
    propertyId: String(propertyId),
    changes: [
      { field: 'date', from: null, to: date },
      ...changed.map((r) => ({ field: r.employee.number, from: say(before.get(r.employeeId)?.status, before.get(r.employeeId)?.overtimeHours), to: say(r.status, r.overtimeHours) })),
    ],
  });
}

/** A month of one employee, approved leave included. */
export async function attendanceMonth(e: EmployeeRow, month: string): Promise<AttendanceMonth> {
  const dates = daysOfMonth(month);
  const [first, last] = [dates[0]!, dates.at(-1)!];
  const [marks, leaves] = await Promise.all([
    Attendance.find({ employeeId: e._id, date: { $gte: first, $lte: last } }).lean<AttendanceDoc[]>(),
    Leave.find({ employeeId: e._id, status: 'approved', from: { $lte: last }, to: { $gte: first } }).lean<LeaveDoc[]>(),
  ]);
  const byDate = new Map(marks.map((m) => [m.date, m]));
  const days = dates.map((date): AttendanceDay => {
    const leave = leaves.find((l) => l.from <= date && date <= l.to);
    const mark = byDate.get(date);
    return { date, status: leave ? 'leave' : (mark?.status ?? null), leaveType: leave?.type ?? null, overtimeHours: leave ? 0 : (mark?.overtimeHours ?? 0), outside: !isEmployed(e, date) };
  });
  const totals = Object.fromEntries(ATTENDANCE_STATUSES.map((s) => [s, days.filter((d) => d.status === s).length])) as Record<AttendanceStatus, number>;
  return { month, days, totals: { ...totals, overtimeHours: days.reduce((n, d) => n + d.overtimeHours, 0) } };
}
