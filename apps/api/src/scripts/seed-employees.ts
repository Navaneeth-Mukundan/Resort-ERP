import type { Types } from 'mongoose';
import { addDays, addMonths, daysBetween, monthsOfService } from '@resort/shared';
import type { AttendanceStatus, EmployeeDocumentType, LeaveStatus, LeaveType } from '@resort/shared';
import { asOrg, nextSequence, todayInZone } from '../modules/bookings/service';
import { Attendance, Employee, EmployeeDocument, Leave } from '../modules/employees/models';
import { loadDepartments } from '../modules/employees/service';
import { Property } from '../modules/identity/models';
import { iban } from './seed-expenses';

/** First name, last name, nationality, department, designation, months of service, basic salary in dirhams. All made up. */
type Person = [string, string, string, string, string, number, number];
const STAFF: Record<string, Person[]> = {
  saadiyat: [
    ['Mariam', 'Al Suwaidi', 'AE', 'Administration', 'Property manager', 62, 14_000],
    ['Grace', 'Villanueva', 'PH', 'Front office', 'Front office manager', 47, 7_500],
    ['Anil', 'Thapa', 'NP', 'Front office', 'Receptionist', 19, 3_600],
    ['Sunita', 'Rai', 'NP', 'Housekeeping', 'Housekeeping supervisor', 38, 3_800],
    ['Lakshmi', 'Nair', 'IN', 'Housekeeping', 'Room attendant', 26, 1_900],
    ['Joy', 'Mendoza', 'PH', 'Housekeeping', 'Room attendant', 8, 1_800],
    ['Rashid', 'Khan', 'PK', 'Maintenance', 'Technician', 31, 2_800],
    ['Babu', 'Hossain', 'BD', 'Maintenance', 'Gardener', 53, 1_700],
    ['Samuel', 'Otieno', 'KE', 'Security', 'Security guard', 14, 2_300],
    ['Priya', 'Menon', 'IN', 'Food and beverage', 'Chef', 22, 6_000],
    ['Imran', 'Malik', 'PK', 'Administration', 'Driver', 3, 2_200],
  ],
  yas: [
    ['Hessa', 'Al Marri', 'AE', 'Administration', 'HR officer', 41, 11_000],
    ['Karim', 'Mansour', 'EG', 'Administration', 'Accountant', 35, 8_000],
    ['Elena', 'Petrova', 'BG', 'Front office', 'Front office manager', 29, 7_800],
    ['Daniel', 'Reyes', 'PH', 'Front office', 'Receptionist', 16, 3_700],
    ['Aisha', 'Noor', 'KE', 'Front office', 'Concierge', 11, 3_900],
    ['Vikram', 'Singh', 'IN', 'Front office', 'Night auditor', 24, 4_200],
    ['Rosa', 'Dela Cruz', 'PH', 'Housekeeping', 'Housekeeping supervisor', 57, 4_000],
    ['Kumari', 'Perera', 'LK', 'Housekeeping', 'Room attendant', 20, 1_900],
    ['Bishnu', 'Gurung', 'NP', 'Housekeeping', 'Laundry attendant', 9, 1_700],
    ['Marco', 'Bellini', 'IT', 'Food and beverage', 'Restaurant supervisor', 27, 6_500],
    ['Thomas', 'George', 'IN', 'Food and beverage', 'Cook', 33, 3_400],
    ['Mercy', 'Wanjiru', 'KE', 'Food and beverage', 'Waiter', 5, 2_000],
    ['Arif', 'Rahman', 'BD', 'Maintenance', 'Maintenance supervisor', 44, 4_500],
    ['Joseph', 'Mathew', 'IN', 'Maintenance', 'Pool attendant', 18, 2_100],
  ],
};
const DOCUMENTS: [EmployeeDocumentType, string][] = [['passport', 'N'], ['visa', '201/2024/'], ['emirates_id', '784-1990-'], ['labour_card', '1'], ['contract', 'MB']];
/** Per property: who (place in the list), which document, and days until it expires. Everything else has months left. */
const URGENT: [number, EmployeeDocumentType, number][] = [[2, 'visa', -4], [4, 'emirates_id', 5], [6, 'labour_card', 18], [7, 'passport', 27], [9, 'visa', 44], [3, 'contract', 58]];
/** Per property: who, type, first day from today, days, status, reason. */
const LEAVES: [number, LeaveType, number, number, LeaveStatus, string][] = [
  [3, 'annual', -2, 7, 'approved', 'Visiting family'],
  [6, 'sick', -16, 3, 'approved', 'Flu, with a medical certificate'],
  [1, 'annual', 12, 10, 'approved', 'Trip home'],
  [4, 'annual', 20, 14, 'pending', 'Wedding in the family'],
  [8, 'unpaid', 9, 4, 'pending', 'Moving to a new flat'],
  [9, 'annual', 2, 12, 'rejected', 'Holiday'],
];

/** About 25 made-up employees with pay, documents, six weeks of attendance and some leave. Skipped when there is anyone. */
export async function seedEmployees(orgId: Types.ObjectId): Promise<number> {
  return asOrg(orgId, async () => {
    if (await Employee.exists({})) return 0;
    const departments = await loadDepartments();
    let added = 0;
    for (const property of await Property.find({ orgId, slug: { $in: Object.keys(STAFF) } }).sort({ createdAt: 1 }).lean()) {
      const scope = { orgId, propertyId: property._id as Types.ObjectId };
      const today = todayInZone(property.timezone);
      const staff: { _id: Types.ObjectId; joiningDate: string }[] = [];
      for (const [i, [firstName, lastName, nationality, departmentName, designation, months, basic]] of STAFF[property.slug]!.entries()) {
        const n = added + i;
        const department = departments.find((d) => d.name === departmentName) ?? departments[0]!;
        const joiningDate = addDays(addMonths(today, -months), -((i * 5) % 20));
        // Long-serving staff were there before the system: their balance starts from what HR had on paper.
        const opening = monthsOfService(joiningDate, today) > 12 ? { date: `${addMonths(today, -2).slice(0, 7)}-01`, days: 6 + ((i * 4) % 17) } : null;
        const allowance = (share: number) => Math.round((basic * share) / 50) * 5_000;
        const row = await Employee.create({
          ...scope,
          number: `${property.code}-S-${String(await nextSequence(scope, 'employee')).padStart(3, '0')}`,
          firstName,
          lastName,
          phone: `+97150555${String(1100 + n)}`,
          email: `${firstName}.${lastName}@staff.example.com`.toLowerCase().replaceAll(' ', ''),
          nationality,
          dateOfBirth: `${1978 + ((n * 7) % 22)}-${String(1 + (n % 12)).padStart(2, '0')}-${String(3 + (n % 24)).padStart(2, '0')}`,
          address: 'Staff housing, Abu Dhabi',
          emergencyName: `Family of ${firstName}`,
          emergencyPhone: `+97150555${String(2100 + n)}`,
          departmentId: department._id,
          designationId: department.designations.find((d) => d.name === designation)?._id ?? null,
          joiningDate,
          leaveOpening: opening,
          pay: { basic: basic * 100, housing: allowance(0.3), transport: allowance(0.1), other: i % 3 === 0 ? 20_000 : 0, bankName: 'Example Bank', iban: iban(5000 + n), routingCode: '033000000', wpsPersonId: `1000000000${String(1000 + n)}` },
        });
        staff.push({ _id: row._id, joiningDate });
        const documents = nationality === 'AE' ? DOCUMENTS.filter(([type]) => type !== 'visa' && type !== 'labour_card') : DOCUMENTS;
        await EmployeeDocument.insertMany(
          documents.map(([type, prefix], k) => {
            const expiryDate = addDays(today, URGENT.find(([who, t]) => who === i && t === type)?.[2] ?? 130 + ((n * 37 + k * 83) % 560));
            return { employeeId: row._id, type, number: `${prefix}${String(4_100_000 + n * 977 + k * 13)}`, issueDate: addMonths(expiryDate, type === 'passport' ? -120 : -24), expiryDate };
          }),
        );
      }

      const leaves = LEAVES.map(([who, type, start, days, status, reason]) => {
        const from = addDays(today, start);
        const decided = status === 'pending' ? {} : { decidedBy: 'Demo Owner', decidedAt: new Date() };
        return { employeeId: staff[who]!._id, type, from, to: addDays(from, days - 1), reason, status, submittedBy: 'Demo Owner', ...decided, decisionReason: status === 'rejected' ? 'Too many people are away that week' : '' };
      });
      await Leave.insertMany(leaves);

      const marks = staff.flatMap((e, i) =>
        Array.from({ length: 41 }, (_, k) => addDays(today, k - 41))
          .filter((date) => date >= e.joiningDate && !leaves.some((l) => l.status === 'approved' && l.employeeId === e._id && l.from <= date && date <= l.to))
          .map((date) => {
            const n = daysBetween('2026-01-01', date);
            const status: AttendanceStatus = (n + i) % 7 === 0 ? 'off' : (n * 7 + i * 13) % 61 === 0 ? 'absent' : (n * 5 + i * 11) % 47 === 0 ? 'half_day' : 'present';
            return { employeeId: e._id, date, status, overtimeHours: status === 'present' && (n * 3 + i * 5) % 11 === 0 ? 1.5 + (i % 3) / 2 : 0 };
          }),
      );
      await Attendance.insertMany(marks);
      added += staff.length;
    }
    return added;
  });
}
