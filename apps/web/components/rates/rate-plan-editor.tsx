'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus, Trash2 } from 'lucide-react';
import { CANCELLATION_POLICIES, MEAL_PLANS, aedToFils, createRatePlanSchema, filsToAedInput } from '@resort/shared';
import type { RatePlanFields, RatePlanRecord } from '@resort/shared';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { DatePicker } from '@/components/kit/date-picker';
import { Drawer } from '@/components/kit/drawer';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { useOffered } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { usePropertyMutation, useUnitTypes } from '@/lib/api/hooks/properties';
import { unitsApi } from '@/lib/api/hooks/units';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { todayString } from '@/lib/dates';
import { cn } from '@/lib/utils';

interface Props {
  propertyId: string;
  editing: RatePlanRecord | 'new' | null;
  canManage: boolean;
  onClose: () => void;
}

export function RatePlanEditor({ propertyId, editing, canManage, onClose }: Props) {
  const t = useTranslations('rates.plans.editor');
  return (
    <Drawer
      open={editing !== null}
      onOpenChange={(open) => !open && onClose()}
      title={editing === null || editing === 'new' ? t('newTitle') : t('editTitle', { name: editing.name })}
      className="max-w-xl"
    >
      {editing !== null ? <EditorBody key={editing === 'new' ? 'new' : editing.id} propertyId={propertyId} editing={editing} canManage={canManage} onClose={onClose} /> : null}
    </Drawer>
  );
}

interface SeasonDraft {
  name: string;
  from: string;
  to: string;
  rate: string;
  weekendRate: string;
}

const aed = (s: string): number | null => {
  if (s.trim() === '') return null;
  try {
    return aedToFils(s);
  } catch {
    return Number.NaN;
  }
};

function EditorBody({ propertyId, editing, canManage, onClose }: Props & { editing: RatePlanRecord | 'new' }) {
  const t = useTranslations('rates.plans.editor');
  const tp = useTranslations('rates.plans');
  const message = useApiErrorMessage();
  const types = useUnitTypes(propertyId);
  const mealPlans = useOffered().mealPlans;
  const plan = editing === 'new' ? null : editing;
  const [v, setV] = useState({
    name: plan?.name ?? '',
    unitTypeId: plan?.unitTypeId ?? '',
    baseRate: plan ? filsToAedInput(plan.baseRate) : '',
    weekendRate: plan?.weekendRate != null ? filsToAedInput(plan.weekendRate) : '',
    minStay: String(plan?.minStay ?? 1),
    maxStay: plan?.maxStay != null ? String(plan.maxStay) : '',
    extraAdult: plan ? filsToAedInput(plan.extraAdult) : '0',
    extraChild: plan ? filsToAedInput(plan.extraChild) : '0',
    mealPlan: plan?.mealPlan ?? mealPlans[0]!,
    policy: plan?.cancellation.policy ?? 'moderate',
    freeUntilDays: String(plan?.cancellation.freeUntilDays ?? 3),
    penaltyNights: String(plan?.cancellation.penaltyNights ?? 1),
    active: plan?.active ?? true,
  });
  const [days, setDays] = useState<number[]>(plan?.weekendDays ?? [5, 6]);
  const [seasons, setSeasons] = useState<SeasonDraft[]>(
    (plan?.seasonalOverrides ?? []).map((s) => ({ name: s.name, from: s.from, to: s.to, rate: filsToAedInput(s.rate), weekendRate: s.weekendRate === null ? '' : filsToAedInput(s.weekendRate) })),
  );
  const [bad, setBad] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const set = (key: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [key]: e.target.value }));
  const setSeason = (i: number, key: keyof SeasonDraft, value: string) => setSeasons((all) => all.map((s, j) => (j === i ? { ...s, [key]: value } : s)));

  const chosenType = v.unitTypeId || (types.data ?? [])[0]?.id || '';
  const save = usePropertyMutation((input: RatePlanFields) => (plan ? unitsApi.updatePlan(propertyId, plan.id, input) : unitsApi.createPlan(propertyId, input)));
  const remove = usePropertyMutation(() => unitsApi.removePlan(propertyId, plan?.id ?? ''));

  function submit() {
    const money = { baseRate: aed(v.baseRate), weekendRate: aed(v.weekendRate), extraAdult: aed(v.extraAdult) ?? 0, extraChild: aed(v.extraChild) ?? 0 };
    const seasonRows = seasons.map((s) => ({ name: s.name, from: s.from, to: s.to, rate: aed(s.rate), weekendRate: aed(s.weekendRate) }));
    const problems = new Set<string>();
    if (money.baseRate === null || Number.isNaN(money.baseRate)) problems.add('baseRate');
    if (Number.isNaN(money.weekendRate)) problems.add('weekendRate');
    if (Number.isNaN(money.extraAdult)) problems.add('extraAdult');
    if (Number.isNaN(money.extraChild)) problems.add('extraChild');
    seasonRows.forEach((s, i) => {
      if (s.rate === null || Number.isNaN(s.rate) || Number.isNaN(s.weekendRate)) problems.add(`season${i}`);
    });
    if (problems.size > 0) return setBad(problems);
    const parsed = createRatePlanSchema.safeParse({
      name: v.name,
      unitTypeId: chosenType,
      baseRate: money.baseRate,
      weekendRate: money.weekendRate,
      weekendDays: days,
      seasonalOverrides: seasonRows,
      minStay: Number(v.minStay),
      maxStay: v.maxStay.trim() === '' ? null : Number(v.maxStay),
      extraAdult: money.extraAdult,
      extraChild: money.extraChild,
      mealPlan: v.mealPlan,
      cancellation: { policy: v.policy, freeUntilDays: Number(v.freeUntilDays), penaltyNights: Number(v.penaltyNights) },
      active: v.active,
    });
    if (!parsed.success) {
      return setBad(new Set(parsed.error.issues.map((i) => (i.path[0] === 'seasonalOverrides' ? `season${String(i.path[1])}` : String(i.path[0])))));
    }
    setBad(new Set());
    save.mutate(parsed.data, {
      onSuccess: () => {
        toast({ title: plan ? t('saved') : t('created'), tone: 'success' });
        onClose();
      },
      onError: (e) => toast({ title: message(e), tone: 'danger' }),
    });
  }

  const readOnly = !canManage;
  const money = (key: keyof typeof v, label: string, hint?: string) => (
    <Field label={label} hint={hint} invalid={bad.has(key)}>
      {(p) => <Input {...p} inputMode="decimal" dir="ltr" value={String(v[key])} onChange={set(key)} />}
    </Field>
  );

  return (
    <div className="space-y-8">
      <fieldset disabled={readOnly} className="space-y-8">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('name')} invalid={bad.has('name')}>
            {(p) => <Input {...p} value={v.name} onChange={set('name')} autoComplete="off" />}
          </Field>
          <Field label={t('unitType')} invalid={bad.has('unitTypeId')}>
            {(p) => (
              <Select {...p} value={chosenType} onChange={set('unitTypeId')} disabled={plan !== null || readOnly}>
                {(types.data ?? []).map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </Select>
            )}
          </Field>
          {money('baseRate', t('baseRate'))}
          {money('weekendRate', t('weekendRate'), t('weekendRateHint'))}
        </div>

        <div className="space-y-2">
          <p className="text-small text-ink">{t('weekendDays')}</p>
          <ul className="flex flex-wrap gap-2">
            {[0, 1, 2, 3, 4, 5, 6].map((d) => (
              <li key={d}>
                <button
                  type="button"
                  aria-pressed={days.includes(d)}
                  onClick={() => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))}
                  className={cn('rounded-full px-4 py-1.5 text-small transition-colors duration-fast ease-standard', days.includes(d) ? 'bg-ink text-bg' : 'bg-surface-2 text-muted hover:text-ink')}
                >
                  {t(`days.${d}`)}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <section aria-labelledby="plan-seasons" className="space-y-3">
          <div>
            <h3 id="plan-seasons" className="text-h2 text-ink">{t('seasons')}</h3>
            <p className="mt-1 text-small text-muted">{t('seasonsText')}</p>
          </div>
          {seasons.length === 0 ? <p className="text-small text-muted">{t('noSeasons')}</p> : null}
          <ul className="space-y-3">
            {seasons.map((s, i) => (
              <li key={i} className={cn('grid gap-3 rounded-panel bg-surface-2 p-4 sm:grid-cols-2', bad.has(`season${i}`) && 'ring-1 ring-danger')}>
                <Field label={t('seasonName')} className="sm:col-span-2">
                  {(p) => <Input {...p} className="bg-surface" value={s.name} onChange={(e) => setSeason(i, 'name', e.target.value)} autoComplete="off" />}
                </Field>
                <Field label={t('seasonFrom')}>
                  {(p) => <DatePicker {...p} tone="raised" value={s.from} onChange={(v) => setSeason(i, 'from', v)} />}
                </Field>
                <Field label={t('seasonTo')}>
                  {(p) => <DatePicker {...p} tone="raised" min={s.from} value={s.to} onChange={(v) => setSeason(i, 'to', v)} />}
                </Field>
                <Field label={t('seasonRate')}>
                  {(p) => <Input {...p} className="bg-surface" inputMode="decimal" dir="ltr" value={s.rate} onChange={(e) => setSeason(i, 'rate', e.target.value)} />}
                </Field>
                <Field label={t('seasonWeekend')}>
                  {(p) => <Input {...p} className="bg-surface" inputMode="decimal" dir="ltr" value={s.weekendRate} onChange={(e) => setSeason(i, 'weekendRate', e.target.value)} />}
                </Field>
                <div className="sm:col-span-2">
                  <Button type="button" variant="ghost" size="sm" aria-label={t('removeSeason', { name: s.name || String(i + 1) })} onClick={() => setSeasons((all) => all.filter((_, j) => j !== i))}>
                    <Trash2 className="size-4" aria-hidden />
                    {t('removeSeasonShort')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <Button type="button" variant="outline" size="sm" onClick={() => setSeasons((all) => [...all, { name: '', from: todayString(), to: todayString(), rate: v.baseRate, weekendRate: '' }])}>
            <Plus className="size-4" aria-hidden />
            {t('addSeason')}
          </Button>
        </section>

        <section aria-labelledby="plan-stay" className="space-y-3">
          <h3 id="plan-stay" className="text-h2 text-ink">{t('stay')}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('minStay')} invalid={bad.has('minStay')}>
              {(p) => <Input {...p} type="number" min={1} dir="ltr" value={v.minStay} onChange={set('minStay')} />}
            </Field>
            <Field label={t('maxStay')} hint={t('maxStayHint')} invalid={bad.has('maxStay')}>
              {(p) => <Input {...p} type="number" min={1} dir="ltr" value={v.maxStay} onChange={set('maxStay')} />}
            </Field>
          </div>
        </section>

        <section aria-labelledby="plan-extras" className="space-y-3">
          <h3 id="plan-extras" className="text-h2 text-ink">{t('extras')}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {money('extraAdult', t('extraAdult'))}
            {money('extraChild', t('extraChild'))}
          </div>
        </section>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('meal')} invalid={bad.has('mealPlan')} className="sm:col-span-2">
            {(p) => (
              <Select {...p} value={v.mealPlan} onChange={set('mealPlan')}>
                {MEAL_PLANS.filter((m) => m === v.mealPlan || mealPlans.includes(m)).map((m) => (
                  <option key={m} value={m}>{tp(`mealPlans.${m}`)}</option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        <section aria-labelledby="plan-cancel" className="space-y-3">
          <h3 id="plan-cancel" className="text-h2 text-ink">{t('cancellation')}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('policy')} invalid={bad.has('cancellation')} className="sm:col-span-2">
              {(p) => (
                <Select {...p} value={v.policy} onChange={set('policy')}>
                  {CANCELLATION_POLICIES.map((c) => (
                    <option key={c} value={c}>{tp(`policies.${c}`)}</option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('freeUntil')}>
              {(p) => <Input {...p} type="number" min={0} dir="ltr" value={v.freeUntilDays} onChange={set('freeUntilDays')} />}
            </Field>
            <Field label={t('penalty')}>
              {(p) => <Input {...p} type="number" min={0} dir="ltr" value={v.penaltyNights} onChange={set('penaltyNights')} />}
            </Field>
          </div>
        </section>

        <div className="flex items-center justify-between gap-4 rounded-panel bg-surface-2 p-4">
          <label htmlFor="plan-active" className="text-body text-ink">{t('active')}</label>
          <Switch id="plan-active" checked={v.active} onCheckedChange={(c) => setV((s) => ({ ...s, active: c }))} />
        </div>
      </fieldset>

      {bad.size > 0 ? <p role="alert" className="text-small text-danger">{t('invalid')}</p> : null}

      {canManage ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-default pt-6">
          {plan ? (
            <Button variant="ghost" onClick={() => setDeleting(true)}>
              <Trash2 className="size-4" aria-hidden />
              {t('delete')}
            </Button>
          ) : (
            <span />
          )}
          <Button onClick={submit} loading={save.isPending}>{t('save')}</Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteTitle', { name: plan?.name ?? '' })}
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
            onError: (e) => toast({ title: message(e), tone: 'danger' }),
          })
        }
      />
    </div>
  );
}
