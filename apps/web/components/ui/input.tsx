import { forwardRef } from 'react';
import type { InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/** surface-2 fill, no visible border; the global focus ring shows on focus. */
const field =
  'w-full rounded-input bg-surface-2 text-ink placeholder:text-faint transition-colors duration-fast ease-standard hover:bg-surface-3 focus-visible:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:bg-danger-soft';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, type = 'text', ...props }, ref) {
    return <input ref={ref} type={type} className={cn(field, 'h-11 px-4', className)} {...props} />;
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return <textarea ref={ref} className={cn(field, 'min-h-24 px-4 py-3', className)} {...props} />;
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...props }, ref) {
    return (
      <select ref={ref} className={cn(field, 'h-11 px-4', className)} {...props}>
        {children}
      </select>
    );
  },
);
