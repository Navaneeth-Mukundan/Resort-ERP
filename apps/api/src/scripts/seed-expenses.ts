import type { Types } from 'mongoose';
import { DEFAULT_APPROVAL_THRESHOLD, addDays, expenseCost, isIban, lastDayOf, monthOf, needsApproval, vatInside } from '@resort/shared';
import type { ExpenseMethod, ExpenseStatus } from '@resort/shared';
import { Expense, ExpenseCategory, PettyCashEntry, Vendor } from '../modules/expenses/models';
import { pettyCashBook, reconcilePettyCash } from '../modules/expenses/petty-cash';
import { loadCategories } from '../modules/expenses/service';
import { Property } from '../modules/identity/models';
import { Unit } from '../modules/properties/models';
import { asOrg, nextSequence, todayInZone } from '../modules/bookings/service';

/** A made-up account (999 is no real bank) with the right check digits. */
export function iban(account: number): string {
  const bban = `999${String(account).padStart(16, '0')}`;
  for (let check = 2; check < 99; check++) {
    const full = `AE${String(check).padStart(2, '0')}${bban}`;
    if (isIban(full)) return full;
  }
  throw new Error('No check digits fit');
}

/** Name, contact, category, VAT registered. */
const VENDORS = [
  ['Gulf Power Supply', 'Customer desk', 'Electricity', true],
  ['Island Water Company', 'Customer desk', 'Water', true],
  ['Falcon Telecom', 'Business support', 'Internet and phone', true],
  ['White Wave Laundry', 'Operations', 'Laundry', true],
  ['Fresh Harvest Trading', 'Sales', 'Kitchen supplies', true],
  ['Oasis Beverages', 'Sales', 'Beverages', true],
  ['Coolbreeze Technical Services', 'Service desk', 'Repairs', true],
  ['Green Palm Landscaping', 'Site office', 'Pool and garden', true],
  ['Dune Digital Marketing', 'Accounts', 'Online advertising', true],
  ['Corner Hardware', 'Shop', 'Spare parts', false],
] as const;

interface Plan {
  category: string;
  vendor?: (typeof VENDORS)[number][0];
  day: number;
  /** Fils for a property of 11 units; larger ones pay more. */
  amount: number;
  method: ExpenseMethod;
  notes: string;
  /** Without VAT. */
  exempt?: boolean;
}
const MONTHLY: Plan[] = [
  { category: 'Salaries', day: 1, amount: 4_200_000, method: 'bank_transfer', notes: 'Monthly salaries (placeholder until payroll)', exempt: true },
  { category: 'Internet and phone', vendor: 'Falcon Telecom', day: 3, amount: 189_000, method: 'card', notes: 'Internet, phone lines and TV' },
  { category: 'Kitchen supplies', vendor: 'Fresh Harvest Trading', day: 4, amount: 320_000, method: 'bank_transfer', notes: 'Breakfast stock, first half' },
  { category: 'Office supplies', day: 5, amount: 8_500, method: 'petty_cash', notes: 'Printer paper and pens' },
  { category: 'Electricity', vendor: 'Gulf Power Supply', day: 6, amount: 1_180_000, method: 'bank_transfer', notes: 'Electricity bill' },
  { category: 'Water', vendor: 'Island Water Company', day: 7, amount: 340_000, method: 'bank_transfer', notes: 'Water bill' },
  { category: 'Laundry', vendor: 'White Wave Laundry', day: 8, amount: 265_000, method: 'bank_transfer', notes: 'Linen and towels, first half' },
  { category: 'Spare parts', vendor: 'Corner Hardware', day: 9, amount: 14_500, method: 'petty_cash', notes: 'Light bulbs and a door handle', exempt: true },
  { category: 'Pool and garden', vendor: 'Green Palm Landscaping', day: 10, amount: 420_000, method: 'bank_transfer', notes: 'Monthly pool and garden care' },
  { category: 'Beverages', vendor: 'Oasis Beverages', day: 11, amount: 96_000, method: 'card', notes: 'Water, juice and minibar stock' },
  { category: 'Online advertising', vendor: 'Dune Digital Marketing', day: 12, amount: 550_000, method: 'card', notes: 'Search and social campaigns' },
  { category: 'Cleaning supplies', day: 13, amount: 74_000, method: 'card', notes: 'Detergents and cloths' },
  { category: 'Staff meals and transport', day: 14, amount: 18_000, method: 'petty_cash', notes: 'Taxi for the late shift', exempt: true },
  { category: 'Repairs', vendor: 'Coolbreeze Technical Services', day: 16, amount: 285_000, method: 'bank_transfer', notes: 'Air conditioning service' },
  { category: 'Kitchen supplies', vendor: 'Fresh Harvest Trading', day: 18, amount: 295_000, method: 'bank_transfer', notes: 'Breakfast stock, second half' },
  { category: 'Guest supplies', day: 19, amount: 88_000, method: 'card', notes: 'Slippers, soap and coffee capsules' },
  { category: 'Laundry', vendor: 'White Wave Laundry', day: 22, amount: 248_000, method: 'bank_transfer', notes: 'Linen and towels, second half' },
  { category: 'Guest supplies', day: 23, amount: 12_000, method: 'petty_cash', notes: 'Flowers for the reception' },
  { category: 'Bank charges', day: 27, amount: 21_000, method: 'bank_transfer', notes: 'Card terminal fees' },
];
const BUDGETS: Record<string, number> = { Staff: 4_300_000, Electricity: 1_150_000, Water: 360_000, 'Internet and phone': 190_000, Laundry: 500_000, 'Cleaning supplies': 80_000, 'Guest supplies': 110_000, 'Food and beverage': 720_000, Maintenance: 760_000, Marketing: 600_000 };

/** Three months of expenses, vendors, budgets and petty cash for every property that has none. The same numbers on every run. */
export async function seedExpenses(orgId: Types.ObjectId, userId: Types.ObjectId): Promise<number> {
  return asOrg(orgId, async () => {
    let added = 0;
    for (const property of await Property.find({ orgId, status: 'active' }).sort({ createdAt: 1 }).lean()) {
      const scope = { orgId, propertyId: property._id as Types.ObjectId };
      const [used, vendors] = await Promise.all([Expense.exists({ propertyId: scope.propertyId }), Vendor.exists({ propertyId: scope.propertyId })]);
      if (used || vendors) continue;
      const today = todayInZone(property.timezone);
      const current = monthOf(today);
      const previous = monthOf(addDays(`${current}-01`, -1));
      const first = monthOf(addDays(`${previous}-01`, -1));
      const months = [first, previous, current];
      const size = (await Unit.countDocuments({ propertyId: scope.propertyId })) / 11;
      // Whole dirhams; every month a little different.
      const price = (amount: number, i: number, m: number) => Math.round((amount * (amount < 50_000 ? 1 : size) * (94 + ((i * 7 + m * 5) % 13))) / 10_000) * 100;

      const categoryId = new Map((await loadCategories(scope)).map((c) => [c.name, c._id]));
      for (const [name, amount] of Object.entries(BUDGETS)) await ExpenseCategory.updateOne({ _id: categoryId.get(name) }, { $set: { budgets: [{ from: first, amount: Math.round((amount * size) / 10_000) * 10_000 }] } });
      const vendorId = new Map<string, Types.ObjectId>();
      for (const [i, [name, contactName, category, registered]] of VENDORS.entries()) {
        const slug = name.toLowerCase().replaceAll(' ', '-');
        const v = await Vendor.create({ ...scope, name, contactName, phone: `+971 2 555 03${String(i).padStart(2, '0')}`, email: `accounts@${slug}.example.com`, trn: registered ? `1000000001${String(i).padStart(5, '0')}` : '', bankName: 'Example Bank', accountName: `${name} LLC`, iban: iban(1000 + i), categoryId: categoryId.get(category) });
        vendorId.set(name, v._id);
      }

      const row = (p: Omit<Plan, 'day'>, date: string, over: { status?: ExpenseStatus; paid?: boolean; rejectReason?: string } = {}) => {
        const vat = p.exempt ? 0 : vatInside(p.amount);
        const money = { amount: p.amount, vat, vatRecoverable: vat > 0 };
        const status = over.status ?? 'approved';
        const auto = status === 'approved' && !needsApproval(p.amount, DEFAULT_APPROVAL_THRESHOLD);
        const at = new Date(`${date}T08:00:00Z`);
        const paid = over.paid ?? true;
        return {
          ...scope,
          ...money,
          cost: expenseCost(money),
          date,
          categoryId: categoryId.get(p.category),
          vendorId: p.vendor ? vendorId.get(p.vendor) : null,
          notes: p.notes,
          paid,
          method: paid ? p.method : null,
          paidOn: paid ? date : null,
          status,
          autoApproved: auto,
          submittedBy: 'Demo Owner',
          submittedById: userId,
          submittedAt: at,
          ...(status === 'pending' ? {} : { decidedAt: at, ...(auto ? {} : { decidedBy: 'Demo Owner', decidedById: userId }) }),
          rejectReason: over.rejectReason ?? '',
        };
      };
      const rows = months.flatMap((month, m) =>
        MONTHLY.map((p, i) => ({ p: { ...p, amount: price(p.amount, i, m) }, date: `${month}-${String(p.day).padStart(2, '0')}` }))
          .filter(({ date }) => date <= today)
          // Bills of the last week are still to be paid.
          .map(({ p, date }) => row(p, date, { paid: p.method !== 'bank_transfer' || date < addDays(today, -7) })),
      );
      rows.push(
        row({ category: 'Repairs', vendor: 'Coolbreeze Technical Services', amount: price(640_000, 1, 1), method: 'bank_transfer', notes: 'Replace the compressor of a chiller' }, addDays(today, -3), { status: 'pending', paid: false }),
        row({ category: 'Photography and print', vendor: 'Dune Digital Marketing', amount: price(375_000, 2, 1), method: 'bank_transfer', notes: 'New photos of the pool and terrace' }, addDays(today, -2), { status: 'pending', paid: false }),
        row({ category: 'Kitchen supplies', vendor: 'Fresh Harvest Trading', amount: price(182_000, 3, 1), method: 'card', notes: 'Extra stock for the holidays' }, addDays(today, -1), { status: 'pending' }),
        row({ category: 'Office supplies', amount: price(260_000, 4, 1), method: 'card', notes: 'Coffee machine for the office' }, addDays(today, -9), { status: 'rejected', paid: false, rejectReason: 'Not in the budget this quarter' }),
      );
      rows.sort((a, b) => a.date.localeCompare(b.date));
      for (const r of rows) {
        const year = r.date.slice(0, 4);
        const number = `${property.code}-E-${year}-${String(await nextSequence(scope, `expense:${year}`)).padStart(5, '0')}`;
        await Expense.create({ ...r, number });
      }
      added += rows.length;

      await PettyCashEntry.create({ ...scope, kind: 'opening', date: `${first}-01`, amount: 100_000, by: 'Demo Owner' });
      for (const month of [previous, current]) await PettyCashEntry.create({ ...scope, kind: 'top_up', date: `${month}-01`, amount: 50_000, notes: 'Cash from the bank', by: 'Demo Owner' });
      // The oldest month is closed, a little short; the one after it is waiting to be reconciled.
      const book = await pettyCashBook(scope, first, today);
      await reconcilePettyCash(scope, { month: first, expected: book.closing, counted: book.closing - 500, notes: 'A receipt for parking was missing' }, lastDayOf(current));
    }
    return added;
  }, userId);
}
