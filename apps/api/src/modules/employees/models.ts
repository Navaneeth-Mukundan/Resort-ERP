import mongoose, { Schema } from 'mongoose';
import { ATTENDANCE_STATUSES, EMPLOYEE_DOCUMENT_TYPES, EMPLOYEE_STATUSES, EMPLOYMENT_TYPES, LEAVE_STATUSES, LEAVE_TYPES } from '@resort/shared';
import type { AttendanceStatus, EmployeeDocumentType, EmployeePay, EmployeeStatus, EmploymentType, LeaveRules, LeaveStatus, LeaveType } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

type Id = mongoose.Types.ObjectId;
const text = { type: String, default: '' };
const ref = { type: Schema.Types.ObjectId, default: null };
const amount = { type: Number, default: 0, min: 0 };

export interface DepartmentDoc {
  orgId?: Id;
  name: string;
  active: boolean;
  designations: { _id: Id; name: string; active: boolean }[];
}
const departmentSchema = new Schema<DepartmentDoc>({
  name: { type: String, required: true },
  active: { type: Boolean, default: true },
  designations: { type: [new Schema({ name: { type: String, required: true }, active: { type: Boolean, default: true } })], default: [] },
});
departmentSchema.plugin(tenancyPlugin, { property: 'none' });
departmentSchema.index({ orgId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
export const Department = mongoose.model<DepartmentDoc>('Department', departmentSchema);

export interface EmployeeDoc {
  orgId?: Id;
  propertyId?: Id;
  number: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  nationality: string;
  dateOfBirth: string;
  address: string;
  emergencyName: string;
  emergencyPhone: string;
  photoFileId: Id | null;
  /** The account this person signs in with. */
  userId: Id | null;
  departmentId: Id;
  designationId: Id | null;
  employmentType: EmploymentType;
  joiningDate: string;
  status: EmployeeStatus;
  leavingDate: string;
  leaveOpening: { date: string; days: number } | null;
  notes: string;
  pay: EmployeePay;
  createdAt: Date;
  updatedAt: Date;
}
const employeeSchema = new Schema<EmployeeDoc>({
  number: { type: String, required: true },
  firstName: { type: String, required: true },
  lastName: { type: String, required: true },
  phone: text,
  email: text,
  nationality: text,
  dateOfBirth: text,
  address: text,
  emergencyName: text,
  emergencyPhone: text,
  photoFileId: ref,
  userId: ref,
  departmentId: { type: Schema.Types.ObjectId, required: true },
  designationId: ref,
  employmentType: { type: String, enum: EMPLOYMENT_TYPES, default: 'full_time' },
  joiningDate: { type: String, required: true },
  status: { type: String, enum: EMPLOYEE_STATUSES, default: 'active' },
  leavingDate: text,
  leaveOpening: { type: new Schema({ date: String, days: Number }, { _id: false }), default: null },
  notes: text,
  pay: { basic: amount, housing: amount, transport: amount, other: amount, bankName: text, iban: text, routingCode: text, wpsPersonId: text },
});
employeeSchema.plugin(tenancyPlugin, { property: 'required' });
employeeSchema.index({ orgId: 1, number: 1 }, { unique: true });
employeeSchema.index({ orgId: 1, userId: 1 }, { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } }, name: 'one_account' });
employeeSchema.index({ propertyId: 1, status: 1, firstName: 1 });
employeeSchema.index({ departmentId: 1 });
export const Employee = mongoose.model<EmployeeDoc>('Employee', employeeSchema);

/*
 * The rows below belong to an employee, not to a property, so they follow someone who is transferred. They are only ever
 * reached through an employee the caller may see.
 */

export interface EmployeeDocumentDoc {
  orgId?: Id;
  employeeId: Id;
  type: EmployeeDocumentType;
  number: string;
  issueDate: string;
  expiryDate: string;
  files: { _id: Id; name: string; mimeType: string; size: number; storageKey: string }[];
  /** The closest alert (60, 30 or 7 days) that was emailed for this expiry date. */
  alerted: number | null;
  createdAt: Date;
  updatedAt: Date;
}
const documentSchema = new Schema<EmployeeDocumentDoc>({
  employeeId: { type: Schema.Types.ObjectId, required: true, index: true },
  type: { type: String, enum: EMPLOYEE_DOCUMENT_TYPES, required: true },
  number: text,
  issueDate: text,
  expiryDate: text,
  files: { type: [new Schema({ name: String, mimeType: String, size: Number, storageKey: { type: String, required: true } })], default: [] },
  alerted: { type: Number, default: null },
});
documentSchema.plugin(tenancyPlugin, { property: 'none', softDelete: true });
documentSchema.index({ orgId: 1, expiryDate: 1 });
export const EmployeeDocument = mongoose.model<EmployeeDocumentDoc>('EmployeeDocument', documentSchema);

export interface AttendanceDoc {
  orgId?: Id;
  employeeId: Id;
  date: string;
  status: AttendanceStatus;
  overtimeHours: number;
}
const attendanceSchema = new Schema<AttendanceDoc>({
  employeeId: { type: Schema.Types.ObjectId, required: true },
  date: { type: String, required: true },
  status: { type: String, enum: ATTENDANCE_STATUSES, required: true },
  overtimeHours: amount,
});
attendanceSchema.plugin(tenancyPlugin, { property: 'none' });
attendanceSchema.index({ employeeId: 1, date: 1 }, { unique: true });
export const Attendance = mongoose.model<AttendanceDoc>('Attendance', attendanceSchema);

export interface LeaveDoc {
  orgId?: Id;
  employeeId: Id;
  type: LeaveType;
  from: string;
  to: string;
  reason: string;
  status: LeaveStatus;
  submittedBy: string;
  decidedBy: string;
  decidedAt: Date | null;
  decisionReason: string;
  createdAt: Date;
}
const leaveSchema = new Schema<LeaveDoc>({
  employeeId: { type: Schema.Types.ObjectId, required: true },
  type: { type: String, enum: LEAVE_TYPES, required: true },
  from: { type: String, required: true },
  to: { type: String, required: true },
  reason: text,
  status: { type: String, enum: LEAVE_STATUSES, default: 'pending' },
  submittedBy: text,
  decidedBy: text,
  decidedAt: { type: Date, default: null },
  decisionReason: text,
});
leaveSchema.plugin(tenancyPlugin, { property: 'none' });
leaveSchema.index({ employeeId: 1, from: 1 });
leaveSchema.index({ orgId: 1, status: 1, from: 1 });
export const Leave = mongoose.model<LeaveDoc>('Leave', leaveSchema);

export interface LeaveRulesDoc extends LeaveRules {
  orgId?: Id;
  verified: { by: string; at: Date } | null;
}
const number = { type: Number, required: true, min: 0 };
/** One row per organization, once someone changed or confirmed the starting values. */
const rulesSchema = new Schema<LeaveRulesDoc>({
  annualDays: number,
  firstYearAfterMonths: number,
  firstYearDaysPerMonth: number,
  carryOverDays: number,
  sickDays: number,
  sickFullPayDays: number,
  sickHalfPayDays: number,
  sickAfterMonths: number,
  verified: { type: new Schema({ by: String, at: Date }, { _id: false }), default: null },
});
rulesSchema.plugin(tenancyPlugin, { property: 'none' });
rulesSchema.index({ orgId: 1 }, { unique: true, name: 'one_per_org' });
export const LeaveRulesModel = mongoose.model<LeaveRulesDoc>('LeaveRules', rulesSchema);
