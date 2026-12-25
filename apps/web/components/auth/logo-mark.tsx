import { PRODUCT_NAME } from '@resort/shared';
import { cn } from '@/lib/utils';

/** Yellow initial circle plus the product name. */
export function LogoMark({ className, nameClassName }: { className?: string; nameClassName?: string }) {
  return (
    <span className={cn('flex items-center gap-3', className)}>
      <span aria-hidden className="flex size-10 items-center justify-center rounded-full bg-accent font-display text-h2 text-accent-fg">
        {PRODUCT_NAME.charAt(0)}
      </span>
      <span className={cn('font-display text-h2 text-ink', nameClassName)}>{PRODUCT_NAME}</span>
    </span>
  );
}
