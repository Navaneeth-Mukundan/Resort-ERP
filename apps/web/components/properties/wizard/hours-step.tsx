'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { updatePropertySchema } from '@resort/shared';
import { Input } from '@/components/ui/input';
import { Field, fieldSet } from './field';
import type { FormStepProps } from './types';

export function HoursStep({ property, formId, onSave, invalid }: FormStepProps) {
  const t = useTranslations('properties.wizard.hours');
  const [checkIn, setCheckIn] = useState(property.checkInTime);
  const [checkOut, setCheckOut] = useState(property.checkOutTime);
  const [bad, setBad] = useState<Set<string>>(new Set());

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = updatePropertySchema.safeParse({ checkInTime: checkIn, checkOutTime: checkOut });
    if (!parsed.success) return setBad(fieldSet(parsed.error.issues.map((i) => i.path.join('.'))));
    setBad(new Set());
    await onSave(parsed.data);
  }

  return (
    <form id={formId} onSubmit={submit} noValidate className="space-y-6">
      <p className="text-body text-muted">{t('text')}</p>
      <div className="grid gap-6 sm:grid-cols-2">
        <Field label={t('checkIn')} invalid={bad.has('checkInTime') || invalid.has('checkInTime')}>
          {(p) => <Input {...p} type="time" dir="ltr" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />}
        </Field>
        <Field label={t('checkOut')} invalid={bad.has('checkOutTime') || invalid.has('checkOutTime')}>
          {(p) => <Input {...p} type="time" dir="ltr" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />}
        </Field>
      </div>
    </form>
  );
}
