'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Plus, X } from 'lucide-react';
import { FOLIO_KINDS, filsToAedInput, formatAed } from '@resort/shared';
import type { FolioRecord } from '@resort/shared';
import { parseAed } from '@/components/bookings/aed';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { billingApi } from '@/lib/api/hooks/billing';
import { useBookingMutation } from '@/lib/api/hooks/bookings';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { propertyPath } from '@/lib/shell/paths';

/** Opens a bill for a restaurant table or a walk-in guest, or changes one (`folio`) that has no invoice yet. */
export function FolioLinesDialog({ propertyId, slug, folio, onClose }: { propertyId: string; slug: string; folio?: FolioRecord; onClose: () => void }) {
  const t = useTranslations('billing.lines');
  const router = useRouter();
  const message = useApiErrorMessage();
  const [kind, setKind] = useState<(typeof FOLIO_KINDS)[number]>('restaurant');
  const [name, setName] = useState(folio?.name ?? '');
  const [rows, setRows] = useState(folio?.lines.length ? folio.lines.map((l) => ({ name: l.name, quantity: String(l.quantity), price: filsToAedInput(l.unitPrice) })) : [{ name: '', quantity: '1', price: '' }]);
  const change = (i: number, over: Partial<(typeof rows)[number]>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...over } : r)));
  const lines = rows.filter((r) => r.name.trim() || r.price.trim()).map((r) => ({ name: r.name.trim(), quantity: /^[1-9]\d{0,2}$/.test(r.quantity.trim()) ? Number(r.quantity) : 0, unitPrice: parseAed(r.price) }));
  const ready = name.trim() !== '' && lines.every((l) => l.name && l.quantity > 0 && l.unitPrice !== null);
  const input = { name: name.trim(), lines: lines.map((l) => ({ ...l, unitPrice: l.unitPrice ?? 0 })) };
  const run = useBookingMutation(() => (folio ? billingApi.updateFolio(propertyId, folio.id, input) : billingApi.createFolio(propertyId, { kind, ...input })));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{folio ? t('editTitle') : t('title')}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <div className="mt-6 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            {folio ? null : (
              <Field label={t('kind')}>
                {(p) => (
                  <Select {...p} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                    {FOLIO_KINDS.map((k) => <option key={k} value={k}>{t(`kinds.${k}`)}</option>)}
                  </Select>
                )}
              </Field>
            )}
            <Field label={t('name')} hint={t('nameHint')}>{(p) => <Input {...p} value={name} maxLength={150} onChange={(e) => setName(e.target.value)} />}</Field>
          </div>
          <ul className="space-y-3">
            {rows.map((r, i) => (
              <li key={i} className="flex items-end gap-3">
                <Field label={t('item')} className="flex-1">{(p) => <Input {...p} value={r.name} maxLength={80} onChange={(e) => change(i, { name: e.target.value })} />}</Field>
                <Field label={t('quantity')} className="w-20">{(p) => <Input {...p} dir="ltr" inputMode="numeric" value={r.quantity} onChange={(e) => change(i, { quantity: e.target.value })} />}</Field>
                <Field label={t('price')} className="w-32">{(p) => <Input {...p} dir="ltr" inputMode="decimal" value={r.price} onChange={(e) => change(i, { price: e.target.value })} />}</Field>
                <Button variant="ghost" size="icon" aria-label={t('remove', { number: i + 1 })} onClick={() => setRows(rows.filter((_, n) => n !== i))}><X className="size-4" aria-hidden /></Button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button variant="secondary" size="sm" onClick={() => setRows([...rows, { name: '', quantity: '1', price: '' }])}><Plus className="size-4" aria-hidden />{t('add')}</Button>
            <p className="text-small text-ink" aria-live="polite">{t('subtotal', { amount: formatAed(lines.reduce((s, l) => s + l.quantity * (l.unitPrice ?? 0), 0)) })}</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
          <Button
            disabled={!ready || run.isPending}
            loading={run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: (f) => {
                  toast({ title: folio ? t('saved') : t('opened', { number: f.number }), tone: 'success' });
                  onClose();
                  if (!folio) router.push(propertyPath(slug, `billing/folios/${f.id}`));
                },
                onError: (e) => toast({ title: message(e), tone: 'danger' }),
              })
            }
          >
            {folio ? t('save') : t('open')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Who the invoice is made out to. With `issue`, saving also issues the tax invoice. */
export function BillToDialog({ propertyId, slug, folio, issue, onClose }: { propertyId: string; slug: string; folio: FolioRecord; issue: boolean; onClose: () => void }) {
  const t = useTranslations('billing.billTo');
  const router = useRouter();
  const message = useApiErrorMessage();
  const [v, setV] = useState(folio.billTo);
  const badTrn = v.trn.trim() !== '' && !/^\d{15}$/.test(v.trn.trim());
  const run = useBookingMutation(async () => {
    await billingApi.updateFolio(propertyId, folio.id, { billTo: { name: v.name.trim(), trn: v.trn.trim(), address: v.address.trim() } });
    return issue ? billingApi.issueInvoice(propertyId, folio.id) : null;
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogTitle>{issue ? t('issueTitle') : t('title')}</DialogTitle>
        <DialogDescription>{issue ? t('issueText', { total: formatAed(folio.total) }) : t('text')}</DialogDescription>
        <div className="mt-6 space-y-4">
          <Field label={t('name')}>{(p) => <Input {...p} value={v.name} maxLength={150} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
          <Field label={t('trn')} hint={t('trnHint')} invalid={badTrn}>{(p) => <Input {...p} dir="ltr" inputMode="numeric" value={v.trn} maxLength={15} onChange={(e) => setV({ ...v, trn: e.target.value })} />}</Field>
          <Field label={t('address')}>{(p) => <Textarea {...p} rows={2} value={v.address} maxLength={300} onChange={(e) => setV({ ...v, address: e.target.value })} />}</Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
          <Button
            disabled={!v.name.trim() || badTrn || run.isPending}
            loading={run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: (invoice) => {
                  toast({ title: invoice ? t('issued', { number: invoice.number }) : t('saved'), tone: 'success' });
                  onClose();
                  if (invoice) router.push(propertyPath(slug, `billing/invoices/${invoice.id}`));
                },
                onError: (e) => toast({ title: message(e), tone: 'danger' }),
              })
            }
          >
            {issue ? t('issue') : t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
