'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowDown, ArrowUp, Pencil, Plus, Receipt, Trash2 } from 'lucide-react';
import { TAX_CATEGORIES, TAX_KINDS, formatAed, priceBooking } from '@resort/shared';
import type { TaxCategory, TaxConfigFields, TaxConfigRecord, TaxKind } from '@resort/shared';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { parseAed, parsePercent } from '@/components/bookings/aed';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Field } from '@/components/properties/wizard/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardEyebrow, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { bookingsApi, useBookingMutation, useTaxConfigs } from '@/lib/api/hooks/bookings';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';

const fmtPercent = (bp: number): string => `${(bp / 100).toLocaleString('en', { maximumFractionDigits: 2 })}%`;

/** A tax rule priced on a 3-night stay of one unit, with the same engine the bookings use. */
function exampleOf(rules: TaxConfigRecord[] | TaxConfigFields[], nightly: number, extras: number) {
  const taxes = rules.map((r, i) => ({ ...r, id: 'id' in r ? r.id : `draft-${i}` }));
  return priceBooking({
    arrival: '2026-01-05',
    departure: '2026-01-08',
    units: [{ key: 'example', adults: 2, children: 0, occupancy: 2, plan: { baseRate: nightly, weekendRate: null, weekendDays: [], seasonalOverrides: [], extraAdult: 0, extraChild: 0 } }],
    extras: extras > 0 ? [{ name: 'Extras', quantity: 1, unitPrice: extras, mode: 'per_stay' }] : [],
    taxes,
  });
}

function Example({ rules }: { rules: TaxConfigRecord[] | TaxConfigFields[] }) {
  const t = useTranslations('settings.taxes.example');
  const [rate, setRate] = useState('1000');
  const [extras, setExtras] = useState('0');
  const nightly = parseAed(rate) ?? 0;
  const extra = parseAed(extras) ?? 0;
  const result = useMemo(() => (nightly > 0 ? exampleOf(rules, nightly, extra) : null), [rules, nightly, extra]);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('rate')}>{(p) => <Input {...p} dir="ltr" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />}</Field>
        <Field label={t('extras')}>{(p) => <Input {...p} dir="ltr" inputMode="decimal" value={extras} onChange={(e) => setExtras(e.target.value)} />}</Field>
      </div>
      {result ? (
        <dl className="space-y-2 rounded-card bg-surface-2 p-4 text-small" aria-live="polite">
          <div className="flex justify-between gap-4"><dt className="text-muted">{t('nights', { nights: result.nights, rate: formatAed(nightly) })}</dt><dd><MoneyText fils={result.accommodationTotal} className="text-ink" /></dd></div>
          {result.extrasTotal > 0 ? <div className="flex justify-between gap-4"><dt className="text-muted">{t('extrasLine')}</dt><dd><MoneyText fils={result.extrasTotal} className="text-ink" /></dd></div> : null}
          {result.taxes.map((tax) => (
            <div key={tax.id} className="flex justify-between gap-4">
              <dt className="text-muted">{tax.inclusive ? t('taxIncluded', { name: tax.name }) : tax.name}</dt>
              <dd><MoneyText fils={tax.amount} className="text-ink" /></dd>
            </div>
          ))}
          <div className="flex justify-between gap-4 border-t border-default pt-2">
            <dt className="text-body-strong text-ink">{t('total')}</dt>
            <dd><MoneyText fils={result.grandTotal} className="text-ink" /></dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}

interface Draft {
  name: string;
  kind: TaxKind;
  value: string;
  inclusive: boolean;
  compound: boolean;
  appliesTo: TaxCategory[];
  enabled: boolean;
}

const toDraft = (r: TaxConfigRecord | null): Draft =>
  r
    ? { name: r.name, kind: r.kind, value: r.kind === 'percentage' ? String(r.value / 100) : (r.value / 100).toFixed(2), inclusive: r.inclusive, compound: r.compound, appliesTo: r.appliesTo, enabled: r.enabled }
    : { name: '', kind: 'percentage', value: '0', inclusive: false, compound: false, appliesTo: ['accommodation'], enabled: true };

function fieldsOf(d: Draft, order: number): TaxConfigFields | null {
  const value = d.kind === 'percentage' ? parsePercent(d.value) : parseAed(d.value);
  if (value == null || !d.name.trim() || d.appliesTo.length === 0) return null;
  if (d.kind === 'percentage' && value > 100_000) return null;
  return { name: d.name.trim(), kind: d.kind, value, inclusive: d.inclusive, compound: d.compound && !d.inclusive, order, appliesTo: d.appliesTo, enabled: d.enabled };
}

function TaxDialog({ rule, rules, propertyId, open, onOpenChange }: { rule: TaxConfigRecord | null; rules: TaxConfigRecord[]; propertyId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('settings.taxes.dialog');
  const message = useApiErrorMessage();
  const [draft, setDraft] = useState<Draft>(toDraft(rule));
  const order = rule?.order ?? Math.max(0, ...rules.map((r) => r.order)) + 10;
  const fields = fieldsOf(draft, order);
  const save = useBookingMutation(() => (rule ? bookingsApi.updateTax(propertyId, rule.id, fields!) : bookingsApi.createTax(propertyId, fields!)));
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const toggleCategory = (c: TaxCategory) => set('appliesTo', draft.appliesTo.includes(c) ? draft.appliesTo.filter((x) => x !== c) : [...draft.appliesTo, c]);
  const others = rules.filter((r) => r.id !== rule?.id);
  const preview = fields ? [...others, { ...fields }].sort((a, b) => a.order - b.order) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{rule ? t('editTitle') : t('addTitle')}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <div className="mt-6 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('name')} invalid={!draft.name.trim()}>{(p) => <Input {...p} value={draft.name} maxLength={60} onChange={(e) => set('name', e.target.value)} />}</Field>
            <Field label={t('kind')}>
              {(p) => (
                <Select {...p} value={draft.kind} onChange={(e) => set('kind', e.target.value as TaxKind)}>
                  {TAX_KINDS.map((k) => (
                    <option key={k} value={k}>{t(`kinds.${k}`)}</option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={draft.kind === 'percentage' ? t('valuePercent') : t('valueAed')} invalid={fields === null && draft.name.trim().length > 0}>
              {(p) => <Input {...p} dir="ltr" inputMode="decimal" value={draft.value} onChange={(e) => set('value', e.target.value)} />}
            </Field>
          </div>
          <div className="space-y-3">
            <label className="flex items-start gap-3 text-small text-ink">
              <Switch checked={draft.inclusive} onCheckedChange={(v) => set('inclusive', v)} aria-label={t('inclusive')} />
              <span>{t('inclusive')}<span className="block text-caption text-muted">{t('inclusiveHint')}</span></span>
            </label>
            <label className="flex items-start gap-3 text-small text-ink">
              <Switch checked={draft.compound && !draft.inclusive} disabled={draft.inclusive || draft.kind !== 'percentage'} onCheckedChange={(v) => set('compound', v)} aria-label={t('compound')} />
              <span>{t('compound')}<span className="block text-caption text-muted">{t('compoundHint')}</span></span>
            </label>
            <fieldset className="space-y-2">
              <legend className="text-small text-muted">{t('appliesTo')}</legend>
              <div className="flex flex-wrap gap-4">
                {TAX_CATEGORIES.map((c) => (
                  <label key={c} className="flex items-center gap-3 text-small text-ink">
                    <Switch checked={draft.appliesTo.includes(c)} onCheckedChange={() => toggleCategory(c)} aria-label={t(`categories.${c}`)} />
                    {t(`categories.${c}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex items-center gap-3 text-small text-ink">
              <Switch checked={draft.enabled} onCheckedChange={(v) => set('enabled', v)} aria-label={t('enabled')} />
              {t('enabled')}
            </label>
          </div>
          {preview ? (
            <div className="space-y-3 border-t border-default pt-4">
              <CardEyebrow>{t('example')}</CardEyebrow>
              <Example rules={preview} />
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('cancel')}</Button>
          <Button
            disabled={!fields || save.isPending}
            loading={save.isPending}
            onClick={() =>
              save.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('saved'), tone: 'success' });
                  onOpenChange(false);
                },
                onError: (e) => toast({ title: message(e), tone: 'danger' }),
              })
            }
          >
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Settings, Taxes and fees: the rules the pricing engine charges, in the order it applies them. */
export function TaxesPage() {
  const t = useTranslations('settings.taxes');
  const message = useApiErrorMessage();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const taxes = useTaxConfigs(propertyId);
  const canEdit = can('settings.manage');
  const [editing, setEditing] = useState<TaxConfigRecord | 'new' | null>(null);
  const [removing, setRemoving] = useState<TaxConfigRecord | null>(null);
  const rules = useMemo(() => [...(taxes.data ?? [])].sort((a, b) => a.order - b.order), [taxes.data]);
  const toggle = useBookingMutation((input: { id: string; enabled: boolean }) => bookingsApi.updateTax(propertyId, input.id, { enabled: input.enabled }));
  const reorder = useBookingMutation(async (next: TaxConfigRecord[]) => {
    await Promise.all(next.map((r, i) => ((i + 1) * 10 === r.order ? null : bookingsApi.updateTax(propertyId, r.id, { order: (i + 1) * 10 }))));
  });
  const remove = useBookingMutation((id: string) => bookingsApi.removeTax(propertyId, id));

  const move = (index: number, by: -1 | 1) => {
    const next = [...rules];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    reorder.mutate(next, { onError: (e) => toast({ title: message(e), tone: 'danger' }) });
  };

  const valueText = (r: TaxConfigRecord): string => (r.kind === 'percentage' ? fmtPercent(r.value) : formatAed(r.value));

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          canEdit ? (
            <Button onClick={() => setEditing('new')}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          ) : null
        }
      />
      {taxes.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : taxes.isError ? (
        <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => taxes.refetch()}>{t('retry')}</Button>} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="space-y-4 lg:col-span-2">
            <CardTitle>{t('listTitle')}</CardTitle>
            <p className="text-small text-muted">{t('orderHint')}</p>
            {rules.length === 0 ? (
              <EmptyState icon={Receipt} title={t('empty')} />
            ) : (
              <ol className="divide-y divide-default">
                {rules.map((r, i) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-4 py-4">
                    <span className="w-6 text-center text-caption tabular-nums text-faint" aria-hidden>{i + 1}</span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="flex flex-wrap items-center gap-2 text-body-strong text-ink">
                        {r.name}
                        {!r.enabled ? <Badge>{t('off')}</Badge> : null}
                        {r.code && r.value === 0 && !r.enabled ? <Badge tone="warning">{t('placeholder')}</Badge> : null}
                      </p>
                      <p className="text-small text-muted">
                        {t(`summary.${r.kind}`, { value: valueText(r) })}
                        {' · '}
                        {r.inclusive ? t('inclusiveShort') : t('exclusiveShort')}
                        {r.compound ? ` · ${t('compoundShort')}` : ''}
                        {' · '}
                        {r.appliesTo.map((c) => t(`categories.${c}`)).join(', ')}
                      </p>
                    </div>
                    {canEdit ? (
                      <div className="flex items-center gap-1">
                        <Switch checked={r.enabled} onCheckedChange={(v) => toggle.mutate({ id: r.id, enabled: v }, { onError: (e) => toast({ title: message(e), tone: 'danger' }) })} aria-label={t('toggle', { name: r.name })} />
                        <Button variant="ghost" size="icon" aria-label={t('moveUp', { name: r.name })} disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)}>
                          <ArrowUp className="size-4" aria-hidden />
                        </Button>
                        <Button variant="ghost" size="icon" aria-label={t('moveDown', { name: r.name })} disabled={i === rules.length - 1 || reorder.isPending} onClick={() => move(i, 1)}>
                          <ArrowDown className="size-4" aria-hidden />
                        </Button>
                        <Button variant="ghost" size="icon" aria-label={t('edit', { name: r.name })} onClick={() => setEditing(r)}>
                          <Pencil className="size-4" aria-hidden />
                        </Button>
                        <Button variant="ghost" size="icon" aria-label={t('delete', { name: r.name })} onClick={() => setRemoving(r)}>
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </Card>
          <Card className="space-y-4 lg:sticky lg:top-6 lg:self-start">
            <CardTitle>{t('example.title')}</CardTitle>
            <p className="text-small text-muted">{t('example.text')}</p>
            <Example rules={rules} />
          </Card>
        </div>
      )}

      {editing ? <TaxDialog key={editing === 'new' ? 'new' : editing.id} rule={editing === 'new' ? null : editing} rules={rules} propertyId={propertyId} open onOpenChange={(o) => !o && setEditing(null)} /> : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('deleteTitle', { name: removing?.name ?? '' })}
        description={t('deleteText')}
        confirmLabel={t('deleteConfirm')}
        loading={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => {
              toast({ title: t('deleted'), tone: 'success' });
              setRemoving(null);
            },
            onError: (e) => toast({ title: message(e), tone: 'danger' }),
          })
        }
      />
    </>
  );
}
