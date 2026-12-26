'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Copy, Trash2, X } from 'lucide-react';
import { UNIT_FEATURES } from '@resort/shared';
import type { UnitFeature, UnitRecord } from '@resort/shared';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { DatePicker } from '@/components/kit/date-picker';
import { Drawer } from '@/components/kit/drawer';
import { FileDropzone } from '@/components/kit/file-dropzone';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { useBlockedBookings } from '@/components/bookings/blocked-bookings';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useToday } from '@/lib/api/hooks/night-audit';
import { usePropertyMutation, useUnitTypes } from '@/lib/api/hooks/properties';
import { unitsApi, useUnit, useUnitBlocks } from '@/lib/api/hooks/units';
import type { UnitFieldsInput } from '@/lib/api/hooks/units';
import { ApiError } from '@/lib/api/errors';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { dayToDate } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { UnitStatusBadge } from './unit-status-badge';
import { useCurrentProperty } from './use-current-property';

interface DrawerProps {
  propertyId: string;
  unitId: string | null;
  onClose: () => void;
  canManage: boolean;
}

/** Everything about one unit: photos, details, features, cleaning status and out-of-order blocks. */
export function UnitDrawer({ propertyId, unitId, onClose, canManage }: DrawerProps) {
  const t = useTranslations('units.drawer');
  const ts = useTranslations('units.status');
  const unit = useUnit(propertyId, unitId);
  const u = unit.data;
  return (
    <Drawer
      open={unitId !== null}
      onOpenChange={(open) => !open && onClose()}
      title={u?.name ?? t('details')}
      description={u ? t('description', { type: u.unitTypeName, status: ts(u.effectiveStatus) }) : undefined}
      className="max-w-xl"
    >
      {u ? (
        // Keyed by id so switching units starts from that unit's saved values.
        <UnitBody key={u.id} propertyId={propertyId} unit={u} canManage={canManage} onClose={onClose} />
      ) : (
        <div className="space-y-4">
          <Skeleton className="h-40 rounded-panel" />
          <Skeleton className="h-10 rounded-panel" />
          <Skeleton className="h-10 rounded-panel" />
        </div>
      )}
    </Drawer>
  );
}

function UnitBody({ propertyId, unit, canManage, onClose }: { propertyId: string; unit: UnitRecord; canManage: boolean; onClose: () => void }) {
  const t = useTranslations('units.drawer');
  const tu = useTranslations('units');
  const message = useApiErrorMessage();
  const types = useUnitTypes(propertyId);
  const [v, setV] = useState({
    name: unit.name,
    unitTypeId: unit.unitTypeId,
    bedrooms: String(unit.bedrooms),
    bathrooms: String(unit.bathrooms),
    maxAdults: String(unit.maxAdults),
    maxChildren: String(unit.maxChildren),
    beds: unit.beds,
    floor: unit.floor,
    sizeM2: unit.sizeM2 === null ? '' : String(unit.sizeM2),
    notes: unit.notes,
    status: unit.status === 'vacant_dirty' ? 'vacant_dirty' : 'vacant_clean',
    active: unit.active,
  });
  const [features, setFeatures] = useState<UnitFeature[]>(unit.features);
  const [bad, setBad] = useState<Set<string>>(new Set());
  const [duplicating, setDuplicating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const set = (key: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [key]: e.target.value }));
  const occupied = unit.status === 'occupied';
  const readOnly = !canManage;

  const save = usePropertyMutation((input: UnitFieldsInput) => unitsApi.update(propertyId, unit.id, input));
  const remove = usePropertyMutation(() => unitsApi.remove(propertyId, unit.id));
  const blocked = useBlockedBookings(useCurrentProperty()?.slug ?? '');

  function submit() {
    const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
    const size = v.sizeM2.trim() === '' ? null : Number(v.sizeM2);
    const input: UnitFieldsInput = {
      name: v.name.trim(),
      unitTypeId: v.unitTypeId,
      bedrooms: num(v.bedrooms),
      bathrooms: num(v.bathrooms),
      maxAdults: num(v.maxAdults),
      maxChildren: num(v.maxChildren),
      beds: v.beds,
      floor: v.floor,
      sizeM2: size !== null && Number.isNaN(size) ? NaN : size,
      features,
      notes: v.notes,
      active: v.active,
      ...(occupied ? {} : { status: v.status as 'vacant_clean' | 'vacant_dirty' }),
    };
    const broken = (['bedrooms', 'bathrooms', 'maxAdults', 'maxChildren'] as const).filter((k) => {
      const n = input[k];
      return n === undefined || !Number.isFinite(n) || (k === 'bathrooms' ? (n * 2) % 1 !== 0 : !Number.isInteger(n));
    });
    if (!input.name || broken.length > 0 || Number.isNaN(input.sizeM2)) {
      setBad(new Set([...(input.name ? [] : ['name']), ...broken, ...(Number.isNaN(input.sizeM2) ? ['sizeM2'] : [])]));
      return;
    }
    setBad(new Set());
    save.mutate(input, {
      onSuccess: () => toast({ title: t('saved'), tone: 'success' }),
      onError: (e) => {
        if (e instanceof ApiError && e.fields) setBad(new Set(Object.keys(e.fields).map((k) => k.split('.')[0] ?? k)));
        if (!blocked.report(e)) toast({ title: message(e), tone: 'danger' });
      },
    });
  }

  const toggleFeature = (f: UnitFeature) => setFeatures((cur) => (cur.includes(f) ? cur.filter((x) => x !== f) : [...cur, f]));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <UnitStatusBadge status={unit.effectiveStatus} />
        {unit.currentBlock ? <BlockNow block={unit.currentBlock} /> : null}
      </div>
      {readOnly ? <p className="text-small text-muted">{t('readOnly')}</p> : null}

      <Photos propertyId={propertyId} unit={unit} canManage={canManage} />

      <section aria-labelledby="unit-details" className="space-y-4">
        <h3 id="unit-details" className="text-h2 text-ink">{t('details')}</h3>
        <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
          <Field label={t('name')} invalid={bad.has('name')} className="sm:col-span-2">
            {(p) => <Input {...p} value={v.name} onChange={set('name')} autoComplete="off" />}
          </Field>
          <Field label={t('unitType')} invalid={bad.has('unitTypeId')}>
            {(p) => (
              <Select {...p} value={v.unitTypeId} onChange={set('unitTypeId')}>
                {(types.data ?? []).map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('floor')} invalid={bad.has('floor')}>
            {(p) => <Input {...p} value={v.floor} onChange={set('floor')} autoComplete="off" />}
          </Field>
          {(['bedrooms', 'bathrooms', 'maxAdults', 'maxChildren'] as const).map((k) => (
            <Field key={k} label={t(k)} invalid={bad.has(k)}>
              {(p) => <Input {...p} type="number" min={0} max={20} step={k === 'bathrooms' ? 0.5 : 1} dir="ltr" value={v[k]} onChange={set(k)} />}
            </Field>
          ))}
          <Field label={t('size')} invalid={bad.has('sizeM2')}>
            {(p) => <Input {...p} type="number" min={1} dir="ltr" value={v.sizeM2} onChange={set('sizeM2')} />}
          </Field>
          <Field label={t('beds')} hint={t('bedsHint')} invalid={bad.has('beds')}>
            {(p) => <Input {...p} value={v.beds} onChange={set('beds')} autoComplete="off" />}
          </Field>
          <Field label={t('status')} hint={occupied ? t('occupiedNote') : undefined} className="sm:col-span-2">
            {(p) => (
              <Select {...p} value={occupied ? 'occupied' : v.status} onChange={set('status')} disabled={occupied || readOnly}>
                {occupied ? <option value="occupied">{tu('status.occupied')}</option> : null}
                <option value="vacant_clean">{tu('status.vacant_clean')}</option>
                <option value="vacant_dirty">{tu('status.vacant_dirty')}</option>
              </Select>
            )}
          </Field>
          <div className="flex items-center justify-between gap-4 rounded-panel bg-surface-2 p-4 sm:col-span-2">
            <label htmlFor="unit-active" className="text-body text-ink">{t('active')}</label>
            <Switch id="unit-active" checked={v.active} onCheckedChange={(c) => setV((s) => ({ ...s, active: c }))} />
          </div>
          <Field label={t('notes')} invalid={bad.has('notes')} className="sm:col-span-2">
            {(p) => <Textarea {...p} rows={3} value={v.notes} onChange={set('notes')} />}
          </Field>
        </fieldset>
      </section>

      <section aria-labelledby="unit-features" className="space-y-3">
        <h3 id="unit-features" className="text-h2 text-ink">{t('features')}</h3>
        <ul className="flex flex-wrap gap-2">
          {UNIT_FEATURES.map((f) => (
            <li key={f}>
              <button
                type="button"
                aria-pressed={features.includes(f)}
                disabled={readOnly}
                onClick={() => toggleFeature(f)}
                className={cn(
                  'rounded-full px-4 py-1.5 text-small transition-colors duration-fast ease-standard disabled:opacity-60',
                  features.includes(f) ? 'bg-ink text-bg' : 'bg-surface-2 text-muted hover:text-ink',
                )}
              >
                {tu(`features.${f}`)}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {canManage ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-default pt-6">
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setDuplicating(true)}>
              <Copy className="size-4" aria-hidden />
              {t('duplicate')}
            </Button>
            <Button variant="ghost" onClick={() => setDeleting(true)}>
              <Trash2 className="size-4" aria-hidden />
              {t('delete')}
            </Button>
          </div>
          <Button onClick={submit} loading={save.isPending}>{t('save')}</Button>
        </div>
      ) : null}

      <Blocks propertyId={propertyId} unit={unit} canManage={canManage} />

      <DuplicateDialog propertyId={propertyId} unit={unit} open={duplicating} onOpenChange={setDuplicating} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteTitle', { name: unit.name })}
        description={t('deleteText')}
        confirmLabel={t('deleteConfirm')}
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              toast({ title: t('deleted'), tone: 'success' });
              setDeleting(false);
              onClose();
            },
            onError: (e) => {
              setDeleting(false);
              if (!blocked.report(e)) toast({ title: message(e), tone: 'danger' });
            },
          })
        }
      />
      {blocked.dialog}
    </div>
  );
}

function BlockNow({ block }: { block: { to: string; reason: string } }) {
  const t = useTranslations('units.drawer');
  const format = useFormatter();
  return <span className="text-small text-muted">{t('blockNow', { date: format.dateTime(dayToDate(block.to), { dateStyle: 'medium', timeZone: 'UTC' }), reason: block.reason })}</span>;
}

function Photos({ propertyId, unit, canManage }: { propertyId: string; unit: UnitRecord; canManage: boolean }) {
  const t = useTranslations('units.drawer');
  const message = useApiErrorMessage();
  const add = usePropertyMutation((file: File) => unitsApi.addPhoto(propertyId, unit.id, file));
  const remove = usePropertyMutation((fileId: string) => unitsApi.removePhoto(propertyId, unit.id, fileId));

  async function onFiles(files: File[]) {
    for (const file of files) {
      try {
        await add.mutateAsync(file);
      } catch (e) {
        toast({ title: message(e), tone: 'danger' });
        break;
      }
    }
  }

  return (
    <section aria-labelledby="unit-photos" className="space-y-3">
      <h3 id="unit-photos" className="text-h2 text-ink">{t('photos')}</h3>
      {unit.photos.length === 0 ? (
        <p className="text-small text-muted">{t('noPhotos')}</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2">
          {unit.photos.map((p, i) => (
            <li key={p.id} className="group relative aspect-video overflow-hidden rounded-panel bg-surface-2">
              <img src={p.url} alt={t('photoAlt', { index: i + 1, name: unit.name })} className="size-full object-cover" loading="lazy" />
              {canManage ? (
                <button
                  type="button"
                  aria-label={t('removePhoto')}
                  onClick={() => remove.mutate(p.id, { onError: (e) => toast({ title: message(e), tone: 'danger' }) })}
                  className="absolute end-1.5 top-1.5 rounded-full bg-scrim p-1.5 text-bg opacity-0 transition-opacity duration-fast focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        <FileDropzone multiple accept="image/jpeg,image/png,image/webp" label={t('addPhotos')} hint={t('photoHint')} onFiles={(f) => void onFiles(f)} className="py-5" />
      ) : null}
    </section>
  );
}

function Blocks({ propertyId, unit, canManage }: { propertyId: string; unit: UnitRecord; canManage: boolean }) {
  const t = useTranslations('units.drawer');
  const format = useFormatter();
  const message = useApiErrorMessage();
  const blocks = useUnitBlocks(propertyId, unit.id);
  const today = useToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reason, setReason] = useState('');
  const [bad, setBad] = useState<Set<string>>(new Set());
  const add = usePropertyMutation((input: { from: string; to: string; reason: string }) => unitsApi.addBlock(propertyId, unit.id, input));
  const remove = usePropertyMutation((id: string) => unitsApi.removeBlock(propertyId, unit.id, id));
  const date = (d: string) => format.dateTime(dayToDate(d), { dateStyle: 'medium', timeZone: 'UTC' });

  function submit() {
    const problems = new Set<string>();
    if (!from) problems.add('from');
    if (!to || to < from) problems.add('to');
    if (!reason.trim()) problems.add('reason');
    setBad(problems);
    if (problems.size > 0) return;
    add.mutate(
      { from, to, reason: reason.trim() },
      {
        onSuccess: () => {
          setReason('');
          toast({ title: t('blockAdded'), tone: 'success' });
        },
        onError: (e) => toast({ title: message(e), tone: 'danger' }),
      },
    );
  }

  return (
    <section aria-labelledby="unit-blocks" className="space-y-3 border-t border-default pt-6">
      <h3 id="unit-blocks" className="text-h2 text-ink">{t('outOfOrder')}</h3>
      {(blocks.data ?? []).length === 0 ? (
        <p className="text-small text-muted">{t('blockNone')}</p>
      ) : (
        <ul className="space-y-2">
          {(blocks.data ?? []).map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-3 rounded-panel bg-surface-2 p-3">
              <p className="text-small text-ink">{t('blockRangeReason', { range: t('blockRange', { from: date(b.from), to: date(b.to) }), reason: b.reason })}</p>
              {canManage ? (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('blockRemove')}
                  onClick={() => remove.mutate(b.id, { onSuccess: () => toast({ title: t('blockRemoved'), tone: 'success' }), onError: (e) => toast({ title: message(e), tone: 'danger' }) })}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        <div className="grid gap-3 rounded-panel bg-surface-2 p-4 sm:grid-cols-2">
          <Field label={t('blockFrom')} invalid={bad.has('from')}>
            {(p) => <DatePicker {...p} tone="raised" value={from} onChange={(v) => { setFrom(v); if (to < v) setTo(v); }} />}
          </Field>
          <Field label={t('blockTo')} invalid={bad.has('to')}>
            {(p) => <DatePicker {...p} tone="raised" min={from} value={to} onChange={setTo} />}
          </Field>
          <Field label={t('blockReason')} hint={t('blockReasonHint')} invalid={bad.has('reason')} className="sm:col-span-2">
            {(p) => <Input {...p} className="bg-surface" value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" />}
          </Field>
          <div className="sm:col-span-2">
            <Button variant="outline" onClick={submit} loading={add.isPending}>{t('blockAdd')}</Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function DuplicateDialog({ propertyId, unit, open, onOpenChange }: { propertyId: string; unit: UnitRecord; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('units.drawer');
  const message = useApiErrorMessage();
  const [name, setName] = useState('');
  const [bad, setBad] = useState(false);
  const copy = usePropertyMutation((n: string) => unitsApi.duplicate(propertyId, unit.id, n));

  function submit() {
    const n = name.trim();
    if (!n) return setBad(true);
    setBad(false);
    copy.mutate(n, {
      onSuccess: (created) => {
        toast({ title: t('duplicated', { name: created.name }), tone: 'success' });
        setName('');
        onOpenChange(false);
      },
      onError: (e) => {
        setBad(true);
        toast({ title: message(e), tone: 'danger' });
      },
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>{t('duplicateTitle', { name: unit.name })}</DialogTitle>
        <DialogDescription>{t('duplicateText')}</DialogDescription>
        <form
          className="mt-6 space-y-6"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label={t('duplicateName')} invalid={bad}>
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />}
          </Field>
          <DialogFooter>
            <Button type="submit" loading={copy.isPending}>{t('duplicateConfirm')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
