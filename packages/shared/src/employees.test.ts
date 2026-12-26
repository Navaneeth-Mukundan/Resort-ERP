import { describe, expect, it } from 'vitest';
import { UAE_LEAVE_RULES as R, addMonths, daysOfMonth, employeeSchema, expiryAlert, leaveBalance, leaveDays, monthsOfService, saveAttendanceSchema } from './employees';
import type { LeavePeriod } from './employees';

const annual = (from: string, to: string, status: LeavePeriod['status'] = 'approved'): LeavePeriod => ({ type: 'annual', from, to, status });
const left = (joiningDate: string, today: string, leaves: LeavePeriod[] = [], opening: { date: string; days: number } | null = null) => leaveBalance({ joiningDate, opening }, leaves, R, today).annual;

describe('months of service', () => {
  it('handles short months', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 2)).toBe('2027-02-15');
    expect(monthsOfService('2026-01-31', '2026-02-27')).toBe(0);
    expect(monthsOfService('2026-01-31', '2026-02-28')).toBe(1);
    expect(monthsOfService('2026-05-10', '2027-05-09')).toBe(11);
    expect(monthsOfService('2026-05-10', '2026-05-01')).toBe(0);
    expect(daysOfMonth('2028-02')).toHaveLength(29);
  });
});

describe('annual leave', () => {
  it('earns nothing before six months, two days a month in the first year, thirty a year after', () => {
    expect(left('2026-01-10', '2026-07-09').available).toBe(0);
    expect(left('2026-01-10', '2026-07-10').available).toBe(12);
    expect(left('2026-01-10', '2026-12-31').available).toBe(22);
    expect(left('2026-01-10', '2027-01-10').available).toBe(30);
    expect(left('2026-01-10', '2027-04-10')).toMatchObject({ carried: 30, earned: 7.5, available: 37.5 });
  });

  it('keeps the days of the last year and some of the older ones', () => {
    // Two years, nothing taken: 60 earned, 30 of the last year and 15 older ones stay.
    expect(left('2024-01-10', '2026-01-10')).toMatchObject({ carried: 45, available: 45 });
    // Leave over the anniversary is split between the two years.
    expect(left('2024-01-10', '2026-01-10', [annual('2026-01-05', '2026-01-14')])).toMatchObject({ carried: 45, taken: 1, booked: 4, available: 40 });
  });

  it('starts from an opening balance and leaves out what came before', () => {
    expect(left('2020-03-01', '2026-06-15', [annual('2026-01-01', '2026-01-10'), annual('2026-06-10', '2026-06-12')], { date: '2026-06-01', days: 18 })).toMatchObject({ carried: 18, earned: 0, taken: 3, available: 15 });
    expect(left('2020-03-01', '2026-07-01', [], { date: '2026-06-01', days: 18 }).available).toBe(20.5);
  });

  it('takes off approved days only, and can go below zero', () => {
    const b = left('2026-01-10', '2026-08-10', [annual('2026-08-01', '2026-08-20'), annual('2026-09-01', '2026-09-05', 'pending'), annual('2026-10-01', '2026-10-05', 'rejected')]);
    expect(b).toEqual({ carried: 0, earned: 14, taken: 10, booked: 10, pending: 5, available: -6 });
  });
});

describe('sick leave', () => {
  it('is paid in full, then half, then not, in a year of service', () => {
    const sick = (from: string, to: string): LeavePeriod => ({ type: 'sick', from, to, status: 'approved' });
    const at = (today: string) => leaveBalance({ joiningDate: '2025-02-01' }, [sick('2026-01-20', '2026-03-31')], R, today).sick;
    expect(at('2026-04-01')).toEqual({ entitled: 90, taken: 59, available: 31, fullPay: 15, halfPay: 30, noPay: 14 });
    expect(at('2026-01-31').taken).toBe(12);
    expect(leaveBalance({ joiningDate: '2026-01-01' }, [], R, '2026-03-01').sick.entitled).toBe(0);
  });
});

describe('expiry alerts', () => {
  it('reach 60, 30 and 7 days, and stay after expiry', () => {
    const at = (expiry: string) => expiryAlert(expiry, '2026-01-01');
    expect([at('2026-03-03'), at('2026-03-02'), at('2026-01-31'), at('2026-02-01'), at('2026-01-08'), at('2025-12-01'), at('')]).toEqual([null, 60, 30, 60, 7, 7, null]);
  });
});

describe('input', () => {
  it('refuses impossible staff and attendance', () => {
    const id = 'a'.repeat(24);
    const ok = { firstName: 'Rahul', lastName: 'Menon', propertyId: id, departmentId: id, joiningDate: '2026-01-01' };
    const bad = (over: object) => employeeSchema.safeParse({ ...ok, ...over }).success;
    expect(bad({})).toBe(true);
    for (const over of [{ status: 'left' }, { leavingDate: '2025-01-01' }, { joiningDate: '2026-02-30' }, { dateOfBirth: '2026-05-01' }, { leaveOpening: { date: '2025-01-01', days: 3 } }, { salary: 1 }]) expect(bad(over), JSON.stringify(over)).toBe(false);
    const entry = (e: object) => saveAttendanceSchema.safeParse({ date: '2026-01-01', entries: [{ employeeId: id, ...e }] }).success;
    expect(entry({ status: 'present', overtimeHours: 1.5 })).toBe(true);
    expect(entry({ status: 'off', overtimeHours: 1 })).toBe(false);
    expect(entry({ status: 'present', overtimeHours: 0.1 })).toBe(false);
    expect(leaveDays('2026-02-27', '2026-03-01')).toBe(3);
  });
});
