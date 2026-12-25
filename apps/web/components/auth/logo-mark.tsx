import { PRODUCT_NAME } from '@resort/shared';
import { cn } from '@/lib/utils';

/** Yellow initial circle plus the product name. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span className={cn('flex items-center gap-3', className)}>
      <span aria-hidden className="flex size-10 items-center justify-center rounded-full bg-accent font-display text-h2 text-accent-fg">
        {PRODUCT_NAME.charAt(0)}
      </span>
      <span className="font-display text-h2 text-ink">{PRODUCT_NAME}</span>
    </span>
  );
}
