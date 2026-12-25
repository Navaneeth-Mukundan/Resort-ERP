'use client';

import { useId } from 'react';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

export interface FieldProps {
  label: string;
  /** True when the server or the schema rejected this field. */
  invalid?: boolean;
  hint?: string;
  className?: string;
  /** Receives the id to put on the control. */
  children: (props: { id: string; 'aria-invalid': true | undefined; 'aria-describedby': string | undefined }) => ReactNode;
}

/** Label, control, then the hint or the (translated) problem. */
export function Field({ label, invalid, hint, className, children }: FieldProps) {
  const t = useTranslations('properties.wizard');
  const id = useId();
  const noteId = `${id}-note`;
  const note = invalid ? t('invalidField') : hint;
  return (
    <div className={cn('space-y-2', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children({ id, 'aria-invalid': invalid ? true : undefined, 'aria-describedby': note ? noteId : undefined })}
      {note ? (
        <p id={noteId} role={invalid ? 'alert' : undefined} className={cn('text-caption', invalid ? 'text-danger' : 'text-faint')}>
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** Field paths a schema or the API complained about, as a set of dotted names. */
export function fieldSet(paths: Iterable<string>): Set<string> {
  return new Set(paths);
}
