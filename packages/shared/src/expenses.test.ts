import { describe, expect, it } from 'vitest';
import { budgetFor, expenseCost, expenseSchema, isIban, lastDayOf, needsApproval, vatInside } from './expenses';

describe('expense rules', () => {
  it('counts VAT as a cost unless it can be claimed back', () => {
    expect(vatInside(10_500)).toBe(500);
    expect(vatInside(9_999)).toBe(476);
    expect(expenseCost({ amount: 10_500, vat: 500, vatRecoverable: true })).toBe(10_000);
    expect(expenseCost({ amount: 10_500, vat: 500, vatRecoverable: false })).toBe(10_500);
  });
  it('needs approval from the limit on', () => {
    expect([99_999, 100_000, 100_001].map((a) => needsApproval(a, 100_000))).toEqual([false, true, true]);
    expect(needsApproval(1, 0)).toBe(true);
  });
  it('uses the budget that was in force in a month', () => {
    const budgets = [{ from: '2026-10', amount: 300 }, { from: '2026-01', amount: 100 }, { from: '2026-12', amount: null }];
    expect(['2025-12', '2026-01', '2026-09', '2026-10', '2026-12', '2027-05'].map((m) => budgetFor(budgets, m))).toEqual([null, 100, 100, 300, null, null]);
  });
  it('knows the last day of a month', () => {
    expect(['2026-02', '2028-02', '2026-12', '2026-04'].map(lastDayOf)).toEqual(['2026-02-28', '2028-02-29', '2026-12-31', '2026-04-30']);
  });
  it('catches a mistyped IBAN', () => {
    expect(isIban('AE070331234567890123456')).toBe(true);
    expect(isIban('GB82WEST12345698765432')).toBe(true);
    expect(isIban('AE070331234567890123465')).toBe(false);
    expect(isIban('AE07')).toBe(false);
  });
  it('asks how and when a paid expense was paid', () => {
    const e = { date: '2026-12-01', categoryId: 'a'.repeat(24), amount: 100 };
    expect(expenseSchema.safeParse(e).success).toBe(true);
    expect(expenseSchema.safeParse({ ...e, paid: true, method: 'card' }).success).toBe(false);
    expect(expenseSchema.safeParse({ ...e, paid: true, method: 'card', paidOn: '2026-12-02' }).success).toBe(true);
  });
});
