import { forwardRef } from 'react';
import type { ButtonHTMLAttributes } from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Pill buttons. Primary is yellow in dark, ink in light. */
export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full text-body-strong transition-colors duration-fast ease-standard disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-fg hover:opacity-90 active:opacity-80',
        accent: 'bg-accent text-accent-fg hover:opacity-90 active:opacity-80',
        secondary: 'bg-surface-2 text-ink hover:bg-surface-3 active:bg-surface-3',
        outline: 'border border-strong bg-transparent text-ink hover:bg-surface-2 active:bg-surface-3',
        ghost: 'text-ink hover:bg-surface-2 active:bg-surface-3',
        danger: 'bg-danger-soft text-danger hover:opacity-80 active:opacity-70',
        link: 'rounded-xs text-accent-text underline-offset-4 hover:underline',
      },
      size: {
        sm: 'h-8 px-4 text-small',
        md: 'h-10 px-5',
        lg: 'h-12 px-7',
        icon: 'size-10',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, asChild = false, loading = false, disabled, children, ...props },
  ref,
) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      ref={ref}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          {children}
        </>
      )}
    </Comp>
  );
});
