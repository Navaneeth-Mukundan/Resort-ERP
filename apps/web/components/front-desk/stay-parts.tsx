'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { CreditCard } from 'lucide-react';
import type { AvailabilityUnit, BookingRecord, BookingUnitRecord } from '@resort/shared';
import { PaymentDialog } from '@/components/billing/payment-dialog';
import { MoneyText } from '@/components/kit/money-text';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { useSession } from '@/lib/auth/session';

export interface StayDialogProps {
  booking: BookingRecord;
  line: BookingUnitRecord;
  propertyId: string;
  slug: string;
  onClose: () => void;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t border-default pt-5">
      <h3 className="text-body-strong text-ink">{title}</h3>
      {children}
    </section>
  );
}

/** What the booking costs, what is paid and what is owed, with a button to take a payment. */
export function BalanceBox({ booking, propertyId }: Pick<StayDialogProps, 'booking' | 'propertyId'>) {
  const t = useTranslations('frontDesk.money');
  const { can } = useSession();
  const [paying, setPaying] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-card bg-surface-2 p-4">
      <dl className="flex flex-wrap gap-6 text-small">
        <div><dt className="text-muted">{t('total')}</dt><dd><MoneyText fils={booking.total} className="text-ink" /></dd></div>
        <div><dt className="text-muted">{t('paid')}</dt><dd><MoneyText fils={booking.paid} className="text-ink" /></dd></div>
        <div><dt className="text-muted">{t('balance')}</dt><dd><MoneyText fils={booking.balance} className={booking.balance > 0 ? 'text-body-strong text-warning' : 'text-ink'} /></dd></div>
      </dl>
      {booking.balance > 0 && can('payments.record') ? (
        <Button variant="outline" size="sm" onClick={() => setPaying(true)}>
          <CreditCard className="size-4" aria-hidden />
          {t('take')}
        </Button>
      ) : null}
      {paying ? <PaymentDialog propertyId={propertyId} folioId={booking.id} balance={booking.balance} maxPayment={null} deposit={booking.paid === 0 && booking.status === 'confirmed'} onClose={() => setPaying(false)} /> : null}
    </div>
  );
}

/** Units to choose from, each with its cleaning status. A unit that is not clean gets a warning, not a refusal. */
export function RoomSelect({ label, groups, value, onChange, placeholder }: { label: string; groups: { name: string; units: Pick<AvailabilityUnit, 'id' | 'name' | 'status'>[] }[]; value: string; onChange: (id: string) => void; placeholder?: string }) {
  const t = useTranslations('frontDesk.room');
  const ts = useTranslations('units.status');
  const chosen = groups.flatMap((g) => g.units).find((u) => u.id === value);
  const option = (u: Pick<AvailabilityUnit, 'id' | 'name' | 'status'>) => <option key={u.id} value={u.id}>{t('option', { unit: u.name, status: ts(u.status) })}</option>;
  return (
    <div className="space-y-2">
      <Field label={label}>
        {(p) => (
          <Select {...p} value={value} onChange={(e) => onChange(e.target.value)}>
            {placeholder ? <option value="">{placeholder}</option> : null}
            {groups.length === 1 ? groups[0]!.units.map(option) : groups.map((g) => <optgroup key={g.name} label={g.name}>{g.units.map(option)}</optgroup>)}
          </Select>
        )}
      </Field>
      {chosen && chosen.status !== 'vacant_clean' ? <p role="status" className="text-small text-warning">{chosen.status === 'occupied' ? t('occupied', { unit: chosen.name }) : t('dirty', { unit: chosen.name })}</p> : null}
    </div>
  );
}
