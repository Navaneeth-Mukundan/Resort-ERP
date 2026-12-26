import { Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { UAE_LEAVE_RULES, leaveBalance, leaveDays } from '@resort/shared';
import type { DecideLeaveInput, LeaveBalance, LeaveRecord, LeaveRequestInput, LeaveRules, LeaveRulesInput, LeaveRulesRecord } from '@resort/shared';
import { conflict, forbidden, invalid, notFound } from '../../core/errors';
import { requireOrgContext } from '../../tenancy/context';
import { diffChanges, writeAudit } from '../audit/service';
import { actor, isDuplicateKey } from '../bookings/service';
import { User } from '../identity/models';
import { Employee, Leave, LeaveRulesModel } from './models';
import type { LeaveDoc, LeaveRulesDoc } from './models';
import { audit, briefer, oid, todayFor } from './service';
import type { Can, EmployeeRow, Row } from './service';

type LeaveRow = Row<LeaveDoc>;

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

const RULE_FIELDS = Object.keys(UAE_LEAVE_RULES) as (keyof LeaveRules)[];
const pickRules = (r: LeaveRules): LeaveRules => Object.fromEntries(RULE_FIELDS.map((k) => [k, r[k]])) as unknown as LeaveRules;

export async function leaveRules(): Promise<LeaveRulesRecord> {
  const row = await LeaveRulesModel.findOne({}).lean<LeaveRulesDoc>();
  return { ...pickRules(row ?? UAE_LEAVE_RULES), verified: row?.verified ? { by: row.verified.by, at: row.verified.at.toISOString() } : null };
}

export async function saveLeaveRules({ verified, ...rules }: LeaveRulesInput): Promise<LeaveRulesRecord> {
  const before = await leaveRules();
  const { by } = await actor();
  const same = before.verified && RULE_FIELDS.every((k) => before[k] === rules[k]);
  // Confirming is for these numbers: whoever saves changed ones confirms them again.
  const next = { ...rules, verified: !verified ? null : same ? { by: before.verified!.by, at: new Date(before.verified!.at) } : { by, at: new Date() } };
  let row = await LeaveRulesModel.findOneAndUpdate({}, { $set: next }, { returnDocument: 'after' }).lean<Row<LeaveRulesDoc>>();
  if (!row) {
    try {
      row = (await LeaveRulesModel.create(next)).toObject() as unknown as Row<LeaveRulesDoc>;
    } catch (e) {
      if (isDuplicateKey(e)) throw conflict('Someone else has just saved the leave rules');
      throw e;
    }
  }
  await writeAudit({ action: 'leave_rules.update', entity: 'leave_rules', entityId: String(row._id), changes: diffChanges({ ...pickRules(before), verified: Boolean(before.verified) }, { ...rules, verified }) });
  return leaveRules();
}

// ---------------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------------

/** The balances of these employees today; for someone who left, on their last day. */
export async function balancesOf(employees: EmployeeRow[], today: string): Promise<Map<string, LeaveBalance>> {
  const [rules, leaves] = await Promise.all([leaveRules(), Leave.find({ employeeId: { $in: employees.map((e) => e._id) }, status: { $in: ['approved', 'pending'] } }).select('employeeId type from to status').lean<LeaveRow[]>()]);
  return new Map(
    employees.map((e) => {
      const on = e.leavingDate && e.leavingDate < today ? e.leavingDate : today;
      return [String(e._id), leaveBalance({ joiningDate: e.joiningDate, opening: e.leaveOpening }, leaves.filter((l) => String(l.employeeId) === String(e._id)), rules, on)];
    }),
  );
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** The email address the caller signs in with: an employee with the same one is the caller. */
async function callerEmail(): Promise<string> {
  const user = await User.findOne({ _id: new Types.ObjectId(requireOrgContext().userId!) }).select('email').lean<{ email: string }>();
  return user?.email ?? '';
}
/** Nobody approves their own leave, except the owner. */
const isOwnLeave = (e: EmployeeRow, email: string, can: Can): boolean => Boolean(email) && e.email === email && !can('org.manage', String(e.propertyId));

export async function toLeaves(app: FastifyInstance, rows: LeaveRow[], employees: EmployeeRow[], today: string, can: Can): Promise<LeaveRecord[]> {
  const byId = new Map(employees.map((e) => [String(e._id), e]));
  const waiting = rows.filter((l) => l.status === 'pending' && l.type === 'annual').map((l) => byId.get(String(l.employeeId))!);
  const [brief, balances, email] = await Promise.all([briefer(app), balancesOf([...new Set(waiting)], today), callerEmail()]);
  return rows.map((l) => {
    const e = byId.get(String(l.employeeId))!;
    return {
      id: String(l._id),
      employee: brief(e),
      type: l.type,
      from: l.from,
      to: l.to,
      days: leaveDays(l.from, l.to),
      reason: l.reason,
      status: l.status,
      submittedBy: l.submittedBy,
      submittedAt: l.createdAt.toISOString(),
      decidedBy: l.decidedBy,
      decidedAt: l.decidedAt?.toISOString() ?? null,
      decisionReason: l.decisionReason,
      approvable: l.status === 'pending' && can('employees.manage', String(e.propertyId)) && !isOwnLeave(e, email, can),
      available: l.status === 'pending' && l.type === 'annual' ? (balances.get(String(e._id))?.annual.available ?? null) : null,
    };
  });
}

export interface LeaveQuery {
  propertyId: string;
  employeeId: string;
  type: '' | LeaveDoc['type'];
  status: '' | LeaveDoc['status'];
}
/** Leave of employees the caller may see. */
export async function findLeaves(query: LeaveQuery, page: { skip: number; limit: number; sort: Record<string, 1 | -1> }): Promise<{ rows: LeaveRow[]; total: number; employees: EmployeeRow[] }> {
  const employees = await Employee.find({ ...(query.propertyId ? { propertyId: oid(query.propertyId, 'Property') } : {}), ...(query.employeeId ? { _id: oid(query.employeeId, 'Employee') } : {}) }).lean<EmployeeRow[]>();
  const where: QueryFilter<LeaveDoc> = { employeeId: { $in: employees.map((e) => e._id) }, ...(query.type ? { type: query.type } : {}), ...(query.status ? { status: query.status } : {}) };
  const [rows, total] = await Promise.all([Leave.find(where).sort(page.sort).skip(page.skip).limit(page.limit).lean<LeaveRow[]>(), Leave.countDocuments(where)]);
  return { rows, total, employees };
}

const overlapping = (l: { employeeId: Types.ObjectId; from: string; to: string }) => ({ employeeId: l.employeeId, status: { $in: ['pending' as const, 'approved' as const] }, from: { $lte: l.to }, to: { $gte: l.from } });
const TAKEN = 'There is already leave on one of these days';

export async function requestLeave(e: EmployeeRow, input: Required<LeaveRequestInput>): Promise<LeaveRow> {
  if (input.from < e.joiningDate) throw invalid({ from: 'This is before the joining date' });
  if (e.leavingDate && input.to > e.leavingDate) throw invalid({ to: 'This is after the last working day' });
  const { type, from, to, reason } = input;
  const period = { employeeId: e._id, from, to };
  if (await Leave.exists(overlapping(period))) throw conflict(TAKEN);
  const { by } = await actor();
  const row = await Leave.create({ ...period, type, reason, submittedBy: by });
  // Two requests at the same moment both pass the check above: one that finds another now gives way.
  if (await Leave.exists({ ...overlapping(period), _id: { $ne: row._id } })) {
    await Leave.deleteOne({ _id: row._id });
    throw conflict(TAKEN);
  }
  await audit(e, 'leave_request', [{ field: 'leave', from: null, to: `${type} ${from} to ${to}` }]);
  return row.toObject() as unknown as LeaveRow;
}

export async function loadLeave(id: string): Promise<{ leave: LeaveRow; employee: EmployeeRow }> {
  const leave = await Leave.findOne({ _id: oid(id, 'Leave') }).lean<LeaveRow>();
  const employee = leave ? await Employee.findOne({ _id: leave.employeeId }).lean<EmployeeRow>() : null;
  if (!leave || !employee) throw notFound('Leave');
  return { leave, employee };
}

/** Approves or rejects a request that is waiting, or cancels one that is waiting or approved. */
export async function decideLeave(leave: LeaveRow, e: EmployeeRow, input: DecideLeaveInput, can: Can): Promise<LeaveRow> {
  const from = input.decision === 'cancel' ? (['pending', 'approved'] as const) : (['pending'] as const);
  if (!(from as readonly string[]).includes(leave.status)) throw conflict('This leave has already been decided');
  if (input.decision === 'approve' && isOwnLeave(e, await callerEmail(), can)) throw forbidden('Another person has to approve your own leave');
  const status = ({ approve: 'approved', reject: 'rejected', cancel: 'cancelled' } as const)[input.decision];
  const reason = input.decision === 'approve' ? '' : input.reason;
  const row = await Leave.findOneAndUpdate({ _id: leave._id, status: { $in: [...from] } }, { $set: { status, decidedBy: (await actor()).by, decidedAt: new Date(), decisionReason: reason } }, { returnDocument: 'after' }).lean<LeaveRow>();
  if (!row) throw conflict('This leave has already been decided');
  await audit(e, `leave_${input.decision}`, [{ field: 'leave', from: null, to: `${leave.type} ${leave.from} to ${leave.to}` }, { field: 'status', from: leave.status, to: status }, ...(reason ? [{ field: 'reason', from: null, to: reason }] : [])]);
  return row;
}

export const balanceOf = async (e: EmployeeRow): Promise<LeaveBalance> => (await balancesOf([e], await todayFor(e.propertyId!))).get(String(e._id))!;
