import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { MoneyText } from './money-text';

export interface ListRowProps {
  /** 40px round icon or avatar on surface-2. */
  leading: ReactNode;
  title: string;
  subtitle?: string;
  /** Integer fils. Positive (incoming) renders in success color. */
  amountFils?: number;
  /** Custom end content instead of an amount. */
  trailing?: ReactNode;
  className?: string;
}

/** Recent payments, arrivals… 40px round leading, title + muted sub-line, amount at the end. */
export function ListRow({ leading, title, subtitle, amountFils, trailing, className }: ListRowProps) {
  return (
    <li className={cn('flex items-center gap-4 py-3', className)}>
      <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-2 text-ink">
        {leading}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-body-strong text-ink">{title}</p>
        {subtitle ? <p className="truncate text-small text-muted">{subtitle}</p> : null}
      </div>
      {amountFils !== undefined ? (
        <MoneyText
          fils={amountFils}
          className={cn('text-body-strong', amountFils > 0 ? 'text-success' : 'text-ink')}
          showPlus={amountFils > 0}
        />
      ) : null}
      {trailing}
    </li>
  );
}
