'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { FileDown, FileMinus, Mail } from 'lucide-react';
import { useStamp } from '@/components/bookings/use-stamp';
import { ErrorState } from '@/components/kit/error-state';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { billingApi, useInvoice } from '@/lib/api/hooks/billing';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { cn } from '@/lib/utils';
import { CreditNoteDialog, EmailInvoiceDialog } from './invoice-dialogs';

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex justify-between gap-6">
    <dt className="text-muted">{label}</dt>
    <dd className="text-end tabular-nums text-ink">{children}</dd>
  </div>
);

/** An issued tax invoice or credit note on screen, with its PDF, email and correction. It cannot be edited. */
export function InvoicePage({ invoiceId }: { invoiceId: string }) {
  const t = useTranslations('billing.invoice');
  const locale = useLocale();
  const format = useFormatter();
  const stamp = useStamp();
  const message = useApiErrorMessage();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const invoice = useInvoice(propertyId, invoiceId);
  const [dialog, setDialog] = useState<'credit' | 'email' | null>(null);

  if (invoice.isPending) return <Skeleton className="h-96 w-full" />;
  if (invoice.isError || !invoice.data) return <ErrorState description={t('loadError')} action={<Button variant="secondary" asChild><Link href={`${propertyPath(slug, 'billing')}?tab=invoices`}>{t('back')}</Link></Button>} />;
  const i = invoice.data;
  const isInvoice = i.type === 'invoice';
  const percent = (bp: number) => format.number(bp / 10_000, { style: 'percent', maximumFractionDigits: 2 });
  const hasDiscount = i.lines.some((l) => l.discount > 0);

  // The tab opens on the click itself, or the browser would block it as a pop-up while the link is fetched.
  const openPdf = async () => {
    const tab = window.open('', '_blank');
    try {
      const { url } = await billingApi.pdfUrl(propertyId, i.id);
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch (e) {
      tab?.close();
      toast({ title: message(e), tone: 'danger' });
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={t(`types.${i.type}`)}
        title={i.number}
        description={t('subtitle', { customer: i.customer.name, date: formatDay(i.issueDate, locale) })}
        actions={
          <>
            {i.cancelled ? <Badge tone="danger">{t('cancelled')}</Badge> : null}
            <Button onClick={() => void openPdf()}><FileDown className="size-4" aria-hidden />{t('pdf')}</Button>
            {can('invoices.issue') ? <Button variant="secondary" onClick={() => setDialog('email')}><Mail className="size-4" aria-hidden />{t('email')}</Button> : null}
            {isInvoice && !i.cancelled && can('invoices.manage') ? <Button variant="secondary" onClick={() => setDialog('credit')}><FileMinus className="size-4" aria-hidden />{t('credit')}</Button> : null}
          </>
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-4">
        <Card className="space-y-8 lg:col-span-3">
          <header className="flex flex-wrap items-start justify-between gap-8">
            <div className={cn('space-y-1 text-small text-muted', i.layout.logoPosition === 'end' && 'order-1')}>
              {/* A signed API link that changes on every load. */}
              {i.logoUrl ? <img src={i.logoUrl} alt={i.supplier.name} className="logo-plate mb-4 h-12 w-auto" /> : null}
              <p className="text-body-strong text-ink">{i.supplier.legalName}</p>
              {i.supplier.name !== i.supplier.legalName ? <p>{i.supplier.name}</p> : null}
              <p className="max-w-xs">{i.supplier.address}</p>
              <p className="tabular-nums text-ink">{t('trn', { trn: i.supplier.trn })}</p>
            </div>
            <div className="w-72 space-y-3">
              <h2 className="text-h1 text-ink">{t(`types.${i.type}`)}</h2>
              <dl className="space-y-1 text-small">
                <Fact label={t('number')}>{i.number}</Fact>
                <Fact label={t('issueDate')}>{formatDay(i.issueDate, locale)}</Fact>
                {i.dueDate ? <Fact label={t('dueDate')}>{formatDay(i.dueDate, locale)}</Fact> : null}
                {i.invoiceId ? <Fact label={t('corrects')}><Link className="underline underline-offset-4" href={propertyPath(slug, `billing/invoices/${i.invoiceId}`)}>{i.invoiceNumber}</Link></Fact> : null}
                <Fact label={t('folio')}><Link className="underline underline-offset-4" href={propertyPath(slug, `billing/folios/${i.folioId}`)}>{i.folioNumber}</Link></Fact>
              </dl>
            </div>
          </header>
          <div className="grid gap-6 border-t border-default pt-6 text-small text-muted sm:grid-cols-2">
            <div className="space-y-1">
              <p>{t('billTo')}</p>
              <p className="text-body-strong text-ink">{i.customer.name}</p>
              {i.customer.address ? <p className="whitespace-pre-line">{i.customer.address}</p> : null}
              {i.customer.trn ? <p className="tabular-nums text-ink">{t('trn', { trn: i.customer.trn })}</p> : null}
            </div>
            <div className="space-y-4">
              {i.stay && i.layout.showStay ? (
                <div className="space-y-1">
                  <p>{t('stay')}</p>
                  <p className="text-ink">{t('stayValue', { from: formatDay(i.stay.from, locale), to: formatDay(i.stay.to, locale), units: i.stay.units.join(', ') })}</p>
                </div>
              ) : null}
              {i.reason ? <div className="space-y-1"><p>{t('reason')}</p><p className="text-ink">{i.reason}</p></div> : null}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-small">
              <thead>
                <tr className="text-caption text-muted">
                  <th className="py-2 pe-4 text-start font-normal">{t('columns.description')}</th>
                  {(['quantity', 'unitPrice', ...(hasDiscount ? (['discount'] as const) : []), 'net', 'vatRate', 'vat', 'total'] as const).map((c) => <th key={c} className="py-2 ps-4 text-end font-normal">{t(`columns.${c}`)}</th>)}
                </tr>
              </thead>
              <tbody>
                {i.lines.map((l, n) => (
                  <tr key={n} className="border-t border-default align-top tabular-nums">
                    <td className="py-3 pe-4 text-ink">
                      {l.description}
                      {l.credited > 0 ? <span className="block text-caption text-muted">{t('lineCredited', { amount: format.number(l.credited / 100, { minimumFractionDigits: 2 }) })}</span> : null}
                    </td>
                    <td className="py-3 ps-4 text-end text-ink">{format.number(l.quantity)}</td>
                    {[l.unitPrice, ...(hasDiscount ? [l.discount] : []), l.net].map((v, k) => <td key={k} className="whitespace-nowrap py-3 ps-4 text-end text-ink">{format.number(v / 100, { minimumFractionDigits: 2 })}</td>)}
                    <td className="py-3 ps-4 text-end text-ink">{percent(l.vatRate)}</td>
                    {[l.vat, l.total].map((v, k) => <td key={k} className="whitespace-nowrap py-3 ps-4 text-end text-ink">{format.number(v / 100, { minimumFractionDigits: 2 })}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl className="ms-auto w-full max-w-sm space-y-2 text-small">
            <Fact label={t('subtotal')}><MoneyText fils={i.net} /></Fact>
            {i.vatSummary.map((v) => <Fact key={v.rate} label={t('vatAt', { rate: percent(v.rate) })}><MoneyText fils={v.vat} /></Fact>)}
            <div className="flex items-baseline justify-between gap-6 border-t border-strong pt-3">
              <dt className="text-body-strong text-ink">{isInvoice ? t('grandTotal') : t('creditTotal')}</dt>
              <dd><MoneyText fils={i.total} className="text-h2 text-ink" /></dd>
            </div>
            {isInvoice && i.layout.showPayments ? (
              <>
                <Fact label={t('paid')}><MoneyText fils={i.paid} /></Fact>
                <Fact label={t('due')}><MoneyText fils={Math.max(0, i.total - i.paid)} /></Fact>
              </>
            ) : null}
          </dl>
          {i.footerNote || (isInvoice && i.layout.bankDetails) ? (
            <footer className="space-y-3 border-t border-default pt-6 text-small text-muted">
              {isInvoice && i.layout.bankDetails ? <div><p className="text-ink">{t('bank')}</p><p className="whitespace-pre-line">{i.layout.bankDetails}</p></div> : null}
              {i.footerNote ? <p className="whitespace-pre-line">{i.footerNote}</p> : null}
            </footer>
          ) : null}
        </Card>

        <Card className="space-y-5 text-small text-muted">
          <p>{i.issuedBy ? t('issuedBy', { at: stamp(i.issuedAt), by: i.issuedBy }) : t('issued', { at: stamp(i.issuedAt) })}</p>
          {i.type === 'invoice' ? <p>{t('locked')}</p> : null}
          {i.creditNotes.length > 0 ? (
            <div className="space-y-2">
              <p className="text-body-strong text-ink">{t('creditNotes')}</p>
              {i.creditNotes.map((c) => <p key={c.id} className="flex flex-wrap justify-between gap-2"><Link className="text-ink underline underline-offset-4" href={propertyPath(slug, `billing/invoices/${c.id}`)}>{c.number}</Link><MoneyText fils={-c.total} /></p>)}
            </div>
          ) : null}
          <div className="space-y-2">
            <p className="text-body-strong text-ink">{t('emails')}</p>
            {i.emails.length === 0 ? <p>{t('noEmails')}</p> : i.emails.map((e) => <p key={e.at} className="break-words">{t('emailed', { to: e.to, at: stamp(e.at) })}</p>)}
          </div>
        </Card>
      </div>
      {dialog === 'credit' ? <CreditNoteDialog propertyId={propertyId} slug={slug} invoice={i} onClose={() => setDialog(null)} /> : null}
      {dialog === 'email' ? <EmailInvoiceDialog propertyId={propertyId} invoice={i} onClose={() => setDialog(null)} /> : null}
    </>
  );
}
