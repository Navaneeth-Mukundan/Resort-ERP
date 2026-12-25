import { moneyParts } from '@/lib/format/money';
import { cn } from '@/lib/utils';

export interface MoneyTextProps {
  /** Integer fils. */
  fils: number;
  /** Prefix positive amounts with "+" (incoming payments). */
  showPlus?: boolean;
  className?: string;
}

/** `AED 12,450.00`, tabular; negatives in danger color with a minus sign. */
export function MoneyText({ fils, showPlus, className }: MoneyTextProps) {
  const { text, negative } = moneyParts(fils);
  return (
    <span className={cn('tabular-nums', negative && 'text-danger', className)}>
      {showPlus && !negative ? '+' : ''}
      {text}
    </span>
  );
}
