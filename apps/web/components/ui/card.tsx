import { forwardRef } from 'react';
import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/** Floating card: radius 24, surface step (light adds one soft shadow). No hard borders. */
export const Card = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function Card(
  { className, ...props },
  ref,
) {
  return <div ref={ref} className={cn('rounded-card bg-surface p-card shadow-card', className)} {...props} />;
});

/** Inner panel (radius 18) for nested blocks inside a card. */
export const Panel = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function Panel(
  { className, ...props },
  ref,
) {
  return <div ref={ref} className={cn('rounded-panel bg-surface-2 p-4', className)} {...props} />;
});

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn('text-h1 text-ink', className)} {...props} />;
}

/** Small muted label above a title or number. */
export function CardEyebrow({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-small text-muted', className)} {...props} />;
}
