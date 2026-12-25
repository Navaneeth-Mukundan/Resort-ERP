import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface StepperProps {
  steps: string[];
  /** Zero-based index of the current step. */
  current: number;
  className?: string;
}

/** Wizard progress (add-property, imports). */
export function Stepper({ steps, current, className }: StepperProps) {
  return (
    <ol className={cn('flex items-center gap-2 overflow-x-auto', className)}>
      {steps.map((label, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={label} className="flex items-center gap-2" aria-current={active ? 'step' : undefined}>
            <span
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-full text-caption',
                done && 'bg-primary text-primary-fg',
                active && 'border-2 border-accent bg-surface text-ink',
                !done && !active && 'bg-surface-3 text-muted',
              )}
            >
              {done ? <Check className="size-4" aria-hidden /> : i + 1}
            </span>
            <span className={cn('whitespace-nowrap text-small', active ? 'text-body-strong text-ink' : 'text-muted')}>
              {label}
            </span>
            {i < steps.length - 1 ? <span aria-hidden className="mx-1 h-px w-8 bg-strong" /> : null}
          </li>
        );
      })}
    </ol>
  );
}
