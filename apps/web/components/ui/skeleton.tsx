import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/** Shape it like the real content (width/height via className). */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden className={cn('animate-shimmer rounded-input', className)} {...props} />;
}
