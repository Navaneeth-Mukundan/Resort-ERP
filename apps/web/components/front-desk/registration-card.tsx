'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Printer } from 'lucide-react';
import { useStamp } from '@/components/bookings/use-stamp';
import { PolicyText } from '@/components/bookings/booking-dialogs';
import { useCountries } from '@/components/guests/country';
import { ErrorState } from '@/components/kit/error-state';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useBooking } from '@/lib/api/hooks/bookings';
import { useGuest } from '@/lib/api/hooks/guests';
import { useProperty } from '@/lib/api/hooks/properties';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';

/** One field of the card. Without a value it leaves a line to fill in by hand. */
function Line({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="border-b border-strong pb-1">
      <dt className="text-caption text-muted">{label}</dt>
      <dd className="min-h-6 text-body text-ink">{children}</dd>
    </div>
  );
}

/** The registration card a guest signs on paper: one page per unit. Printing hides everything around the card. */
export function RegistrationCard({ bookingId }: { bookingId: string }) {
  const t = useTranslations('frontDesk.card');
  const tid = useTranslations('guests.idTypes');
  const locale = useLocale();
  const stamp = useStamp();
  const countries = useCountries();
  const { can } = useSession();
  const lineId = useSearchParams().get('unit');
  const current = useCurrentProperty();
  const propertyId = current?.id ?? '';
  const slug = current?.slug ?? '';
  const property = useProperty(propertyId).data;
  const booking = useBooking(propertyId, bookingId);
  const b = booking.data;
  const guest = useGuest(b && can('guests.view') ? b.guest.id : '');
  const back = <Button variant="secondary" asChild><Link href={propertyPath(slug, `bookings/${bookingId}`)}>{t('back')}</Link></Button>;

  if (booking.isError) return <ErrorState description={t('loadError')} action={back} />;
  // Wait for the guest too: a card printed too early would miss the ID.
  if (!b || !property || guest.isLoading) return <Skeleton className="h-96 w-full" />;
  const line = b.units.find((l) => l.lineId === lineId) ?? b.units[0];
  if (!line) return <ErrorState description={t('loadError')} action={back} />;
  const g = guest.data;
  const others = line.stay?.guests ?? [];
  const blanks = Math.max(0, line.adults + line.children - 1 - others.length);

  return (
    <>
      <PageHeader className="print:hidden" title={t('title')} description={t('description')} actions={<>{back}<Button onClick={() => window.print()}><Printer className="size-4" aria-hidden />{t('print')}</Button></>} />
      <Card className="mx-auto max-w-3xl space-y-6 print:max-w-none print:p-0 print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-strong pb-4">
          <div>
            <h2 className="text-h1 text-ink">{property.name}</h2>
            <p className="text-small text-muted">{[property.address.line1, property.address.line2, property.address.city].filter(Boolean).join(', ')}</p>
            <p className="flex flex-wrap gap-x-3 text-small text-muted" dir="ltr">
              {property.contact.phone ? <span>{property.contact.phone}</span> : null}
              {property.contact.email ? <span>{property.contact.email}</span> : null}
            </p>
          </div>
          <div className="text-end">
            <p className="text-body-strong text-ink">{t('heading')}</p>
            <p className="text-small tabular-nums text-muted">{b.confirmationNo}</p>
          </div>
        </header>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
          <Line label={t('name')}>{b.guest.name}</Line>
          <Line label={t('nationality')}>{countries.name(b.guest.nationality)}</Line>
          <Line label={t('phone')}><span dir="ltr">{b.guest.phone}</span></Line>
          <Line label={t('email')}><span dir="ltr">{b.guest.email}</span></Line>
          <Line label={t('idType')}>{g?.idType ? tid(g.idType) : null}</Line>
          <Line label={t('idNumber')}><span dir="ltr">{g?.idNumber}</span></Line>
          <Line label={t('idExpiry')}>{g?.idExpiry ? formatDay(g.idExpiry, locale) : null}</Line>
          <Line label={t('unit')}>{t('unitValue', { unit: line.unitName, type: line.unitTypeName })}</Line>
          <Line label={t('arrival')}>{line.stay?.checkedInAt ? stamp(line.stay.checkedInAt) : formatDay(line.arrival, locale)}</Line>
          <Line label={t('departure')}>{t('departureValue', { day: formatDay(line.departure, locale), time: property.checkOutTime })}</Line>
          <Line label={t('guests')}>{t('guestsValue', { adults: line.adults, children: line.children })}</Line>
          <Line label={t('total')}><MoneyText fils={b.total} className="text-ink" /></Line>
        </dl>

        {others.length + blanks > 0 ? (
          <section className="space-y-3">
            <h3 className="text-body-strong text-ink">{t('others')}</h3>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
              {others.map((o) => <Line key={o.id} label={t('otherLabel')}>{o.nationality ? t('otherValue', { name: o.name, nationality: countries.name(o.nationality) }) : o.name}</Line>)}
              {Array.from({ length: blanks }, (_, i) => <Line key={i} label={t('otherLabel')} />)}
            </dl>
          </section>
        ) : null}

        <section className="space-y-2 text-small text-muted">
          <p>{t('declaration')}</p>
          <p><PolicyText terms={b.terms} /></p>
        </section>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 pt-8">
          <Line label={t('signature')} />
          <Line label={t('date')} />
        </dl>
      </Card>
    </>
  );
}
