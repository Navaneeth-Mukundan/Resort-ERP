'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { CalendarClock, Copy, CreditCard, Eraser, EyeOff, MoreHorizontal, Pencil, Ban, ReceiptText, ShieldAlert, Undo2 } from 'lucide-react';
import { DEFAULT_TIMEZONE, formatAed } from '@resort/shared';
import type { ActivityRecord, BookingRecord } from '@resort/shared';
import { PaymentDialog } from '@/components/billing/payment-dialog';
import { RefundDialog } from '@/components/billing/refund-dialog';
import { Avatar } from '@/components/kit/avatar';
import { ErrorState } from '@/components/kit/error-state';
import { KeyValueList } from '@/components/kit/key-value-list';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { Timeline } from '@/components/kit/timeline';
import type { TimelineEntry } from '@/components/kit/timeline';
import { StayDialogs } from '@/components/front-desk/stay-dialogs';
import type { StayTarget } from '@/components/front-desk/stay-dialogs';
import { StayInfo } from '@/components/front-desk/stay-info';
import { useCountries } from '@/components/guests/country';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardEyebrow, CardTitle } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useBooking, useBookingActivity } from '@/lib/api/hooks/bookings';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useSession } from '@/lib/auth/session';
import { formatDay, todayString } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { BookingSourceLabel, BookingStatusBadge } from './badges';
import { CancelDialog, DuplicateDialog, ModifyDialog, PolicyText, WriteOffDialog } from './booking-dialogs';
import { NightlyTable, PriceBreakdown } from './price-breakdown';
import { useStamp } from './use-stamp';

const MONEY_FIELDS = new Set(['total', 'penalty', 'refund due', 'deposit received', 'deposit', 'payment', 'balance', 'written off', 'left unpaid', 'refund', 'credited']);
const KNOWN_FIELDS = ['refund', 'invoice', 'credit note', 'credited', 'bill to', 'confirmationNo', 'stay', 'units', 'total', 'deposit received', 'deposit', 'payment', 'method', 'balance', 'status', 'reason', 'penalty', 'penalty waived', 'refund due', 'duplicated from', 'arrival', 'departure', 'guests', 'extras', 'discount', 'source', 'groupName', 'notes', 'specialRequests', 'policy', 'written off', 'blacklist warning acknowledged', 'unit', 'key', 'other guests', 'left early', 'left unpaid'];

export function BookingDetailPage({ bookingId }: { bookingId: string }) {
  const t = useTranslations('bookings.detail');
  const tb = useTranslations('bookings');
  const locale = useLocale();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const countries = useCountries();
  const today = useToday();
  const booking = useBooking(propertyId, bookingId);
  const activity = useBookingActivity(propertyId, bookingId);
  const [dialog, setDialog] = useState<'modify' | 'cancel' | 'noShow' | 'duplicate' | 'payment' | 'refund' | 'writeOff' | null>(null);
  const [stayTarget, setStayTarget] = useState<StayTarget | null>(null);
  const stamp = useStamp();

  // A walk-in lands here right after booking, with check-in as the next step.
  const offerCheckIn = useRef(useSearchParams().get('checkIn') === '1');
  const waiting = booking.data?.units.find((l) => l.stayState === 'expected')?.lineId;
  useEffect(() => {
    if (!offerCheckIn.current || !waiting) return;
    offerCheckIn.current = false;
    setStayTarget({ kind: 'checkIn', bookingId, lineId: waiting });
  }, [waiting, bookingId]);

  if (booking.isPending) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-16 w-1/2" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (booking.isError || !booking.data) {
    return <ErrorState description={t('loadError')} action={<Button variant="secondary" asChild><Link href={propertyPath(slug, 'bookings')}>{t('backToList')}</Link></Button>} />;
  }
  const b: BookingRecord = booking.data;
  const open = b.status === 'confirmed' || b.status === 'checked_in';
  const closed = b.status === 'cancelled' || b.status === 'no_show';
  const unitNames = Object.fromEntries(b.units.map((u) => [u.unitId, u.unitName]));
  const guests = b.units.reduce((s, u) => s + u.adults + u.children, 0);

  const value = (field: string, v: unknown): string => {
    if (v == null || v === '') return t('activity.empty');
    if (typeof v === 'number' && MONEY_FIELDS.has(field)) return formatAed(v);
    if (typeof v === 'boolean') return v ? t('activity.yes') : t('activity.no');
    return String(v);
  };
  const fieldLabel = (field: string): string => (KNOWN_FIELDS.includes(field) ? t(`activity.fields.${field}`) : field);
  const entries: TimelineEntry[] = (activity.data ?? []).map((a: ActivityRecord) => {
    const key = a.action.replace('booking.', '');
    return {
      id: a.id,
      title: ['create', 'update', 'cancel', 'no_show', 'payment', 'write_off', 'check_in', 'move_room', 'check_out', 'undo_check_in', 'undo_check_out', 'refund', 'invoice', 'invoice_email', 'credit_note', 'folio_update'].includes(key) ? t(`activity.actions.${key}`) : a.action,
      detail: a.changes.length
        ? a.changes.map((c) => (c.from == null ? t('activity.set', { field: fieldLabel(c.field), to: value(c.field, c.to) }) : t('activity.change', { field: fieldLabel(c.field), from: value(c.field, c.from), to: value(c.field, c.to) }))).join(' · ')
        : undefined,
      at: stamp(a.at),
      actor: a.actor,
    };
  });

  const common = { booking: b, propertyId, slug };
  const g = b.guest;

  return (
    <>
      <PageHeader
        eyebrow={t('eyebrow')}
        title={b.confirmationNo}
        description={t('subtitle', { guest: g.name, arrival: formatDay(b.arrival, locale), departure: formatDay(b.departure, locale), nights: b.nights })}
        actions={
          <>
            <BookingStatusBadge status={b.status} />
            {open && can('bookings.update') ? (
              <Button disabled={Boolean(b.invoice)} onClick={() => setDialog('modify')}>
                <Pencil className="size-4" aria-hidden />
                {t('modify')}
              </Button>
            ) : null}
            {(open || b.balance > 0) && can('payments.record') ? (
              <Button variant="secondary" onClick={() => setDialog('payment')}>
                <CreditCard className="size-4" aria-hidden />
                {t('recordPayment')}
              </Button>
            ) : null}
            {b.balance < 0 && b.paid > 0 && can('payments.refund') ? (
              <Button variant={open ? 'secondary' : 'primary'} onClick={() => setDialog('refund')}>
                <Undo2 className="size-4 rtl:-scale-x-100" aria-hidden />
                {t('refund')}
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary" size="icon" aria-label={t('more')}>
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {can('bookings.create') ? (
                  <DropdownMenuItem onSelect={() => setDialog('duplicate')}>
                    <Copy className="size-4" aria-hidden />
                    {t('duplicate')}
                  </DropdownMenuItem>
                ) : null}
                {closed && b.balance > 0 && can('payments.refund') ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setDialog('writeOff')}>
                      <Eraser className="size-4" aria-hidden />
                      {t('writeOff')}
                    </DropdownMenuItem>
                  </>
                ) : null}
                {b.status === 'confirmed' && !b.invoice && can('bookings.cancel') ? (
                  <>
                    <DropdownMenuSeparator />
                    {b.arrival <= today ? (
                      <DropdownMenuItem onSelect={() => setDialog('noShow')}>
                        <EyeOff className="size-4" aria-hidden />
                        {t('noShow')}
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem onSelect={() => setDialog('cancel')} className="text-danger">
                      <Ban className="size-4" aria-hidden />
                      {t('cancel')}
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      {g.blacklisted ? (
        <p role="alert" className="mb-6 flex items-center gap-2 rounded-card bg-danger-soft p-4 text-small text-danger">
          <ShieldAlert className="size-4 shrink-0" aria-hidden />
          {t('blacklisted', { guest: g.name })}
        </p>
      ) : null}

      {b.invoice ? (
        <p className="mb-6 flex flex-wrap items-center gap-2 rounded-card bg-surface-2 p-4 text-small text-ink">
          <ReceiptText className="size-4 shrink-0 text-muted" aria-hidden />
          <span className="flex-1">{open ? t('invoicedLocked', { number: b.invoice.number }) : t('invoiced', { number: b.invoice.number })}</span>
          {can('invoices.view') ? <Link href={propertyPath(slug, `billing/invoices/${b.invoice.id}`)} className="text-body-strong underline underline-offset-4">{t('openInvoice')}</Link> : null}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="space-y-4">
            <CardTitle>{t('summary')}</CardTitle>
            <KeyValueList
              items={[
                { label: t('status'), value: <BookingStatusBadge status={b.status} /> },
                { label: t('source'), value: <BookingSourceLabel source={b.source} /> },
                { label: t('arrival'), value: <span className="tabular-nums">{formatDay(b.arrival, locale)}</span> },
                { label: t('departure'), value: <span className="tabular-nums">{formatDay(b.departure, locale)}</span> },
                { label: t('nightsLabel'), value: tb('nights', { count: b.nights }) },
                { label: t('guestsLabel'), value: t('guestsValue', { adults: b.units.reduce((s, u) => s + u.adults, 0), children: b.units.reduce((s, u) => s + u.children, 0), total: guests }) },
                ...(b.groupName ? [{ label: t('group'), value: b.groupName }] : []),
                { label: t('created'), value: stamp(b.createdAt) },
              ]}
            />
            {b.cancellation ? (
              <div className="space-y-2 rounded-card bg-danger-soft p-4 text-small">
                <p className="text-body-strong text-danger">{b.cancellation.kind === 'no_show' ? t('cancellation.noShowTitle') : t('cancellation.title')}</p>
                <p className="text-ink">{b.cancellation.reason}</p>
                <p className="text-muted">
                  {b.cancellation.penalty > 0 ? t('cancellation.penalty', { amount: formatAed(b.cancellation.penalty) }) : b.cancellation.waived ? t('cancellation.waived') : t('cancellation.noPenalty')}
                  {b.cancellation.refundDue > 0 ? ` ${t(b.cancellation.settlement === 'credit' ? 'cancellation.credit' : 'cancellation.refund', { amount: formatAed(b.cancellation.refundDue) })}` : ''}
                </p>
                {b.balance > 0 ? <p className="text-body-strong text-warning">{t('cancellation.owed', { amount: formatAed(b.balance) })}</p> : null}
                {b.writeOff ? <p className="text-muted">{t('cancellation.writtenOff', { amount: formatAed(b.writeOff.amount), reason: b.writeOff.reason, by: b.writeOff.by })}</p> : null}
              </div>
            ) : null}
            {b.openBalance ? (
              <div className="space-y-1 rounded-card bg-warning-soft p-4 text-small">
                <p className="text-body-strong text-warning">{b.balance > 0 ? t('openBalance.title', { amount: formatAed(b.balance) }) : t('openBalance.settled')}</p>
                <p className="text-ink">{t('openBalance.text', { amount: formatAed(b.openBalance.amount), by: b.openBalance.by, at: stamp(b.openBalance.at), reason: b.openBalance.reason })}</p>
              </div>
            ) : null}
          </Card>

          <Card className="space-y-6">
            <CardTitle>{t('units')}</CardTitle>
            {b.pricing.units.map((u) => {
              const line = b.units.find((l) => l.unitId === u.key);
              return (
                <div key={u.key} className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <p className="text-body-strong text-ink">
                      {line?.unitName} <span className="text-small font-normal text-muted">{line?.unitTypeName}</span>
                    </p>
                    <p className="flex flex-wrap items-center gap-2 text-small text-muted">
                      <span className="tabular-nums">{t('unitStay', { arrival: formatDay(u.arrival, locale), departure: formatDay(u.departure, locale) })}</span>
                      {line?.ratePlanName}
                      <Badge>{t('occupants', { adults: line?.adults ?? 0, children: line?.children ?? 0 })}</Badge>
                    </p>
                  </div>
                  {line ? <StayInfo booking={b} line={line} slug={slug} canEdit={can('bookings.update')} onAction={setStayTarget} /> : null}
                  <NightlyTable nights={u.nights} />
                </div>
              );
            })}
          </Card>

          <Card className="space-y-4">
            <CardTitle>{t('price')}</CardTitle>
            <PriceBreakdown breakdown={b.pricing} unitNames={unitNames} />
            {b.discount?.reason ? <p className="text-caption text-muted">{t('discountReason', { reason: b.discount.reason })}</p> : null}
          </Card>

          {b.specialRequests ? (
            <Card className="space-y-2">
              <CardTitle>{t('specialRequests')}</CardTitle>
              <p className="whitespace-pre-line text-small text-ink">{b.specialRequests}</p>
            </Card>
          ) : null}

          {b.notes ? (
            <Card className="space-y-2">
              <CardTitle>{t('notes')}</CardTitle>
              <p className="whitespace-pre-line text-small text-ink">{b.notes}</p>
            </Card>
          ) : null}

          <Card className="space-y-4">
            <CardTitle>{t('activity.title')}</CardTitle>
            {activity.isPending ? <Skeleton className="h-24 w-full" /> : entries.length > 0 ? <Timeline entries={entries} /> : <p className="text-small text-muted">{t('activity.none')}</p>}
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="space-y-4">
            <CardEyebrow>{t('guest')}</CardEyebrow>
            <div className="flex items-center gap-3">
              <Avatar name={g.name} />
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-body-strong text-ink">
                  {g.name}
                  {g.vip ? <Badge tone="accent">{t('vip')}</Badge> : null}
                </p>
                <p className="text-small text-muted">{countries.name(g.nationality)}</p>
              </div>
            </div>
            <KeyValueList
              items={[
                { label: t('phone'), value: <span dir="ltr">{g.phone || '—'}</span> },
                { label: t('email'), value: g.email || '—' },
              ]}
            />
            <Button variant="secondary" asChild>
              <Link href={propertyPath(slug, `guests/${g.id}`)}>{t('openGuest')}</Link>
            </Button>
          </Card>

          <Card className="space-y-4">
            <CardEyebrow>{t('payments')}</CardEyebrow>
            <KeyValueList
              items={[
                { label: t('total'), value: <MoneyText fils={b.total} className="text-ink" /> },
                ...(b.credited > 0 ? [{ label: t('credited'), value: <MoneyText fils={-b.credited} /> }] : []),
                { label: t('paid'), value: <MoneyText fils={b.paid} className="text-success" /> },
                { label: closed ? t('feeBalance') : t('balance'), value: <MoneyText fils={b.balance} className={b.balance > 0 ? 'text-warning' : 'text-ink'} /> },
                ...(b.deposit.amount > 0 ? [{ label: t('depositAsked'), value: <MoneyText fils={b.deposit.amount} className="text-ink" /> }] : []),
              ]}
            />
            {b.payments.length > 0 ? (
              <ul className="divide-y divide-default border-t border-default">
                {b.payments.map((p) => (
                  <li key={p.id} className="flex items-baseline justify-between gap-3 py-2 text-small">
                    <span className="text-muted">{t('paymentRow', { kind: t(`paymentKinds.${p.kind}`), method: t(`methods.${p.method}`), at: formatDay(todayString(DEFAULT_TIMEZONE, new Date(p.at)), locale) })}</span>
                    <MoneyText fils={p.kind === 'refund' ? -p.amount : p.amount} className={p.kind === 'refund' ? undefined : 'text-ink'} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-small text-muted">{t('noPayments')}</p>
            )}
            {can('payments.view') ? <Button variant="secondary" asChild><Link href={propertyPath(slug, `billing/folios/${b.id}`)}>{t('openFolio')}</Link></Button> : null}
          </Card>

          <Card className="space-y-2">
            <CardEyebrow>{t('policy')}</CardEyebrow>
            <p className="flex items-start gap-2 text-small text-muted">
              <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span><PolicyText terms={b.terms} /></span>
            </p>
            <p className="text-caption text-faint">{t('policyKeptNote')}</p>
          </Card>
        </div>
      </div>

      <StayDialogs target={stayTarget} propertyId={propertyId} slug={slug} onClose={() => setStayTarget(null)} />
      {dialog === 'modify' ? <ModifyDialog {...common} open onOpenChange={(o) => !o && setDialog(null)} /> : null}
      {dialog === 'cancel' ? <CancelDialog {...common} noShow={false} open onOpenChange={(o) => !o && setDialog(null)} /> : null}
      {dialog === 'noShow' ? <CancelDialog {...common} noShow open onOpenChange={(o) => !o && setDialog(null)} /> : null}
      {dialog === 'duplicate' ? <DuplicateDialog {...common} open onOpenChange={(o) => !o && setDialog(null)} /> : null}
      {dialog === 'writeOff' ? <WriteOffDialog {...common} open onOpenChange={(o) => !o && setDialog(null)} /> : null}
      {dialog === 'payment' ? <PaymentDialog propertyId={propertyId} folioId={b.id} balance={b.balance} maxPayment={open ? null : Math.max(0, b.balance)} deposit={open && b.paid === 0} onClose={() => setDialog(null)} /> : null}
      {dialog === 'refund' ? <RefundDialog propertyId={propertyId} folioId={b.id} balance={b.balance} paid={b.paid} onClose={() => setDialog(null)} /> : null}
    </>
  );
}
