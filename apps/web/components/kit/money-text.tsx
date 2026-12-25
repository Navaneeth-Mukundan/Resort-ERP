import { moneyParts } from '@/lib/format/money';
import { cn } from '@/lib/utils';

export interface MoneyTextProps {
  /** Integer fils. */
  fils: number;
  className?: string;
}

/** `AED 12,450.00`, tabular; negatives in danger color with a minus sign. */
export function MoneyText({ fils, className }: MoneyTextProps) {
  const { text, negative } = moneyParts(fils);
  return (
    <span className={cn('tabular-nums', negative && 'text-danger', className)}>{text}</span>
  );
}
