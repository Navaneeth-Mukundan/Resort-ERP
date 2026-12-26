'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { CreditCard, FileText, Pencil, ReceiptText, Undo2 } from 'lucide-react';
import { formatAed } from '@resort/shared';
import type { FolioEntry } from '@resort/shared';
import { BookingStatusBadge } from '@/components/bookings/badges';
import { useTaxLabel } from '@/components/bookings/price-breakdown';
import { useStamp } from '@/components/bookings/use-stamp';
import { ErrorState } from '@/components/kit/error-state';
import { KeyValueList } from '@/components/kit/key-value-list';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardEyebrow, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useFolio } from '@/lib/api/hooks/billing';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { BillToDialog, FolioLinesDialog } from './folio-dialogs';
import { PaymentDialog } from './payment-dialog';
import { RefundDialog } from './refund-dialog';

/** What a folio line is, and the detail under it. */
function useEntryText() {
  const t = useTranslations('billing.entries');
  const tm = useTranslations('billing.methods');
  const taxLabel = useTaxLabel();
  const stamp = useStamp();
  const locale = useLocale();
  return (e: FolioEntry): { title: string; detail: string[] } => {
    const nights = e.from && e.to ? t('nights', { from: formatDay(e.from, locale), to: formatDay(e.to, locale), count: e.quantity, price: formatAed(e.unitPrice) }) : '';
    const who = e.at ? (e.by ? t('atBy', { at: stamp(e.at), by: e.by }) : stamp(e.at)) : '';
    switch (e.kind) {
      case 'room':
        return { title: t('room', { unit: e.name }), detail: [nights] };
      case 'extra_guests':
        return { title: t('extraGuests', { unit: e.name }), detail: [nights] };
      case 'extra':
        return { title: e.name, detail: e.quantity > 1 ? [t('quantity', { count: e.quantity, price: formatAed(e.unitPrice) })] : [] };
      case 'tax':
        return { title: e.tax ? taxLabel(e.tax) : e.name, detail: e.tax?.inclusive ? [t('included', { amount: formatAed(e.unitPrice) })] : [] };
      case 'credit_note':
        return { title: t('credit_note', { number: e.name }), detail: [who, e.reason] };
      case 'deposit':
      case 'payment':
      case 'refund':
        return { title: t(e.kind, { method: tm(e.method!) }), detail: [who, e.reference, e.reason] };
      default:
        return { title: t(e.kind), detail: [who, e.reason] };
    }
  };
}

type Dialog = 'pay' | 'refund' | 'lines' | 'billTo' | 'issue';

/** One bill: every charge and payment with a running balance, who it is made out to, and its invoices. */
export function FolioPage({ folioId }: { folioId: string }) {
  const t = useTranslations('billing.folio');
  const ts = useTranslations('billing.missing');
  const locale = useLocale();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const folio = useFolio(propertyId, folioId);
  const entryText = useEntryText();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => setDialog(null);

  if (folio.isPending) return <Skeleton className="h-96 w-full" />;
  if (folio.isError || !folio.data) return <ErrorState description={t('loadError')} action={<Button variant="secondary" asChild><Link href={propertyPath(slug, 'billing')}>{t('back')}</Link></Button>} />;
  const f = folio.data;
  const canPay = can('payments.record') && f.maxPayment !== 0;
  const canIssue = can('invoices.issue') && !f.invoiceId && f.total > 0;

  return (
    <>
      <PageHeader
        eyebrow={t(`kinds.${f.kind}`)}
        title={f.number}
        description={f.kind === 'booking' ? t('subtitle', { name: f.name, from: formatDay(f.from, locale), to: formatDay(f.to, locale) }) : t('subtitleDay', { name: f.name, date: formatDay(f.from, locale) })}
        actions={
          <>
            {f.bookingStatus ? <BookingStatusBadge status={f.bookingStatus} /> : null}
            {canPay ? <Button onClick={() => setDialog('pay')}><CreditCard className="size-4" aria-hidden />{t('pay')}</Button> : null}
            {canIssue ? <Button variant={canPay ? 'secondary' : 'primary'} disabled={f.missingForInvoice.length > 0} onClick={() => setDialog('issue')}><ReceiptText className="size-4" aria-hidden />{t('issue')}</Button> : null}
            {can('payments.refund') && f.paid > 0 ? <Button variant={f.balance < 0 ? 'primary' : 'secondary'} onClick={() => setDialog('refund')}><Undo2 className="size-4 rtl:-scale-x-100" aria-hidden />{t('refund')}</Button> : null}
          </>
        }
      />
      {canIssue && f.missingForInvoice.length > 0 ? (
        <p role="status" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-card bg-warning-soft p-4 text-small text-ink">
          {t('missing', { fields: f.missingForInvoice.map((m) => ts(m)).join(', ') })}
          {can('properties.manage') ? <Link href={propertyPath(slug, 'settings/invoices')} className="text-body-strong text-ink underline underline-offset-4">{t('openSettings')}</Link> : null}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-4 lg:col-span-2">
          <div className="flex items-center justify-between gap-3">
            <CardTitle>{t('statement')}</CardTitle>
            {f.kind !== 'booking' && !f.invoiceId && can('payments.record') ? <Button variant="secondary" size="sm" onClick={() => setDialog('lines')}><Pencil className="size-4" aria-hidden />{t('editLines')}</Button> : null}
          </div>
          {f.entries.length === 0 ? (
            <p className="text-small text-muted">{t('empty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-small">
                <thead>
                  <tr className="text-caption text-muted">
                    <th className="py-2 pe-4 text-start font-normal">{t('columns.description')}</th>
                    <th className="py-2 pe-4 text-end font-normal">{t('columns.charge')}</th>
                    <th className="py-2 pe-4 text-end font-normal">{t('columns.credit')}</th>
                    <th className="py-2 text-end font-normal">{t('columns.balance')}</th>
                  </tr>
                </thead>
                <tbody>
                  {f.entries.map((e) => {
                    const { title, detail } = entryText(e);
                    return (
                      <tr key={e.id} className="border-t border-default align-top">
                        <td className="py-3 pe-4">
                          <span className="block text-ink">{title}</span>
                          {detail.filter(Boolean).map((d) => <span key={d} className="block text-caption text-muted">{d}</span>)}
                        </td>
                        <td className="whitespace-nowrap py-3 pe-4 text-end">{e.amount > 0 ? <MoneyText fils={e.amount} className="text-ink" /> : null}</td>
                        <td className="whitespace-nowrap py-3 pe-4 text-end">{e.amount < 0 ? <MoneyText fils={-e.amount} className="text-success" /> : null}</td>
                        <td className="whitespace-nowrap py-3 text-end"><MoneyText fils={e.balance} className={e.balance < 0 ? undefined : 'text-ink'} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="space-y-6">
          <Card className="space-y-4">
            <CardEyebrow>{f.balance < 0 ? t('creditDue') : t('balance')}</CardEyebrow>
            <p className="font-display text-kpi tabular-nums text-ink">{formatAed(Math.abs(f.balance))}</p>
            <KeyValueList
              items={[
                { label: t('total'), value: <MoneyText fils={f.total + f.credited} className="text-ink" /> },
                ...(f.credited > 0 ? [{ label: t('credited'), value: <MoneyText fils={-f.credited} /> }] : []),
                { label: t('paid'), value: <MoneyText fils={f.paid} className="text-success" /> },
              ]}
            />
            {f.posted ? <p className="text-small text-muted">{t('posted', { nights: f.posted.nights, amount: formatAed(f.posted.amount) })}</p> : null}
            {f.kind === 'booking' ? <Button variant="secondary" asChild><Link href={propertyPath(slug, `bookings/${f.id}`)}>{t('openBooking')}</Link></Button> : null}
          </Card>
          <Card className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <CardEyebrow>{t('billTo')}</CardEyebrow>
              {can('payments.record') && !f.invoiceId ? <Button variant="ghost" size="sm" onClick={() => setDialog('billTo')}>{t('edit')}</Button> : null}
            </div>
            <div className="space-y-1 text-small text-muted">
              <p className="text-body-strong text-ink">{f.billTo.name}</p>
              {f.billTo.trn ? <p className="tabular-nums">{t('trn', { trn: f.billTo.trn })}</p> : null}
              {f.billTo.address ? <p className="whitespace-pre-line">{f.billTo.address}</p> : null}
            </div>
          </Card>
          <Card className="space-y-3">
            <CardEyebrow>{t('documents')}</CardEyebrow>
            {f.invoices.length === 0 ? <p className="text-small text-muted">{t('noDocuments')}</p> : null}
            <ul className="divide-y divide-default">
              {f.invoices.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 py-3 text-small">
                  <Link href={propertyPath(slug, `billing/invoices/${i.id}`)} className="flex min-w-0 items-center gap-2 text-ink underline-offset-4 hover:underline">
                    <FileText className="size-4 shrink-0 text-muted" aria-hidden />
                    <span className="truncate">{i.number}</span>
                  </Link>
                  {i.cancelled ? <Badge tone="danger">{t('cancelled')}</Badge> : <MoneyText fils={i.type === 'credit_note' ? -i.total : i.total} className={i.type === 'credit_note' ? undefined : 'text-ink'} />}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      {dialog === 'pay' ? <PaymentDialog propertyId={propertyId} folioId={f.id} balance={f.balance} maxPayment={f.maxPayment} deposit={f.maxPayment === null && f.paid === 0} onClose={close} /> : null}
      {dialog === 'refund' ? <RefundDialog propertyId={propertyId} folioId={f.id} balance={f.balance} paid={f.paid} onClose={close} /> : null}
      {dialog === 'lines' ? <FolioLinesDialog propertyId={propertyId} slug={slug} folio={f} onClose={close} /> : null}
      {dialog === 'billTo' || dialog === 'issue' ? <BillToDialog propertyId={propertyId} slug={slug} folio={f} issue={dialog === 'issue'} onClose={close} /> : null}
    </>
  );
}
