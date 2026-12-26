import { describe, expect, it } from 'vitest';
import { stayFeeAmount, stayFeeSchema } from './front-desk';

describe('early check-in and late check-out fees', () => {
  it('is a fixed amount or a share of one night, in whole fils', () => {
    expect(stayFeeAmount({ mode: 'fixed', value: 15_000 }, 90_000)).toBe(15_000);
    expect(stayFeeAmount({ mode: 'percent_of_night', value: 5000 }, 90_000)).toBe(45_000);
    expect(stayFeeAmount({ mode: 'percent_of_night', value: 3333 }, 100_001)).toBe(33_330);
  });
  it('never suggests more than one night', () => {
    expect(stayFeeSchema.safeParse({ mode: 'percent_of_night', value: 10_001 }).success).toBe(false);
    expect(stayFeeSchema.safeParse({ mode: 'fixed', value: 10_001 }).success).toBe(true);
  });
});
