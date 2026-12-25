import { formatAed } from '@resort/shared';

export interface MoneyParts {
  text: string;
  negative: boolean;
}

/** Single formatting entry point for the UI: `AED 12,450.00`, negatives with a minus sign. */
export function moneyParts(fils: number): MoneyParts {
  return { text: formatAed(fils), negative: fils < 0 };
}
