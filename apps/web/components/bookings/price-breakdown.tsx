'use client';

import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { formatAed } from '@resort/shared';
import type { PriceBreakdown as Breakdown, TaxLine } from '@resort/shared';
import { MoneyText } from '@/components/kit/money-text';
import { formatDay } from '@/lib/dates';
import { cn } from '@/lib/utils';

/** Name of a tax with its rate: "VAT (5%)", "Tourism fee (AED 15.00 per night)", "VAT (5%, included)". */
export function useTaxLabel() {
  const t = useTranslations('bookings.price.tax');
  const format = useFormatter();
  return (tax: Pick<TaxLine, 'name' | 'kind' | 'value' | 'inclusive'>): string => {
    if (tax.kind === 'percentage') {
      const rate = format.number(tax.value / 10_000, { style: 'percent', maximumFractionDigits: 2 });
      return tax.inclusive ? t('percentIncluded', { name: tax.name, rate }) : t('percent', { name: tax.name, rate });
    }
    const amount = formatAed(tax.value);
    const key = tax.kind === 'fixed_per_night' ? 'perNight' : 'perStay';
    return tax.inclusive ? t(`${key}Included`, { name: tax.name, amount }) : t(key, { name: tax.name, amount });
  };
}

export function PriceBreakdown({ breakdown, unitNames, className }: { breakdown: Breakdown; unitNames: Record<string, string>; className?: string }) {
  const t = useTranslations('bookings.price');
  const taxLabel = useTaxLabel();
  const row = 'flex items-baseline justify-between gap-4 text-small';
  return (
    <div className={cn('space-y-2', className)}>
      {breakdown.units.map((u) => (
        <div key={u.key} className="space-y-1">
          <p className={row}>
            <span className="text-ink">{t('accommodation', { name: unitNames[u.key] ?? '', nights: u.nights.length })}</span>
            <MoneyText fils={u.roomTotal} className="text-ink" />
          </p>
          {u.extraGuestTotal > 0 ? (
            <p className={row}>
              <span className="text-muted">{t('extraGuests', { name: unitNames[u.key] ?? '' })}</span>
              <MoneyText fils={u.extraGuestTotal} className="text-muted" />
            </p>
          ) : null}
        </div>
      ))}
      {breakdown.extras.map((e, i) => (
        <p key={`${e.name}-${i}`} className={row}>
          <span className="text-ink">{e.quantity > 1 ? t('extraLineQuantity', { name: e.name, quantity: e.quantity }) : e.name}</span>
          <MoneyText fils={e.amount} className="text-ink" />
        </p>
      ))}
      {breakdown.discount ? (
        <p className={row}>
          <span className="text-success">{t('discount')}</span>
          <MoneyText fils={-breakdown.discount.amount} className="text-success" />
        </p>
      ) : null}
      <hr className="border-default" />
      <p className={row}>
        <span className="text-muted">{t('subtotal')}</span>
        <MoneyText fils={breakdown.netTotal - breakdown.inclusiveTaxTotal} className="text-ink" />
      </p>
      {breakdown.taxes.map((tax) => (
        <p key={tax.id} className={row}>
          <span className="text-muted">{taxLabel(tax)}</span>
          <MoneyText fils={tax.amount} className="text-muted" />
        </p>
      ))}
      <hr className="border-default" />
      <p className="flex items-baseline justify-between gap-4">
        <span className="text-body-strong text-ink">{t('total')}</span>
        <MoneyText fils={breakdown.grandTotal} className="text-h2 text-ink" />
      </p>
    </div>
  );
}

/** Night-by-night prices of one unit. */
export function NightlyTable({ nights }: { nights: Breakdown['units'][number]['nights'] }) {
  const t = useTranslations('bookings.price');
  const ts = useTranslations('bookings.priceSource');
  const locale = useLocale();
  const hasExtra = nights.some((n) => n.extraGuests > 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-small">
        <thead>
          <tr className="text-start text-caption text-muted">
            <th className="py-2 pe-4 text-start font-normal">{t('night')}</th>
            <th className="py-2 pe-4 text-start font-normal">{t('rateSource')}</th>
            <th className="py-2 pe-4 text-end font-normal">{t('rate')}</th>
            {hasExtra ? <th className="py-2 pe-4 text-end font-normal">{t('extraGuestsColumn')}</th> : null}
            <th className="py-2 text-end font-normal">{t('nightTotal')}</th>
          </tr>
        </thead>
        <tbody>
          {nights.map((n) => (
            <tr key={n.date} className="border-t border-default">
              <td className="py-2 pe-4 tabular-nums text-ink">{formatDay(n.date, locale)}</td>
              <td className="py-2 pe-4 text-muted">{ts(n.source)}</td>
              <td className="py-2 pe-4 text-end"><MoneyText fils={n.rate} /></td>
              {hasExtra ? <td className="py-2 pe-4 text-end"><MoneyText fils={n.extraGuests} /></td> : null}
              <td className="py-2 text-end"><MoneyText fils={n.total} className="text-ink" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
