'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { ArrowLeft, ArrowRight, Check, Plus, Trash2 } from 'lucide-react';
import { addDays, daysBetween, formatAed } from '@resort/shared';
import type { AvailabilityType, BookingSource, ExtraMode, GuestRecord, PaymentMethod, QuoteBookingInput } from '@resort/shared';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { DatePicker } from '@/components/kit/date-picker';
import { Stepper } from '@/components/kit/stepper';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { useCurrentProperty, useOffered } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardEyebrow, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ErrorState } from '@/components/kit/error-state';
import { bookingsApi, useAvailability, useBookingMutation, useQuote } from '@/lib/api/hooks/bookings';
import { ApiError } from '@/lib/api/errors';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { formatDay, isDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { cn } from '@/lib/utils';
import { parseAed, parsePercent } from './aed';
import { GuestPicker } from './guest-picker';
import { PriceBreakdown } from './price-breakdown';

const EXTRA_MODE_LIST: ExtraMode[] = ['per_stay', 'per_night', 'per_person', 'per_person_night'];

interface Line {
  unitId: string;
  unitName: string;
  unitTypeId: string;
  ratePlanId: string | null;
  adults: number;
  children: number;
  customRate: string;
  maxAdults: number;
  maxChildren: number;
}
interface ExtraRow {
  name: string;
  quantity: number;
  unitPrice: string;
  mode: ExtraMode;
}

const numberFrom = (v: string, min: number, max: number): number => Math.min(max, Math.max(min, Math.floor(Number(v) || 0)));

/** The create-booking flow: dates, units with live prices, guest, plan/extras/discount, deposit and confirm, with the price on the side. */
export function CreateBookingPage() {
  const t = useTranslations('bookings.create');
  const tp = useTranslations('bookings.price');
  const ts = useTranslations('bookings.sources');
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const message = useApiErrorMessage();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const today = useToday();

  // Dragging over empty nights on the reservations calendar arrives here with the stay and the unit filled in.
  const params = useSearchParams();
  const preArrival = params.get('arrival') ?? '';
  const preDeparture = params.get('departure') ?? '';
  const prefilled = isDay(preArrival) && isDay(preDeparture) && preArrival < preDeparture;
  const preUnit = prefilled ? params.get('unitId') : null;
  // The front desk's walk-in button: arrival is already today, and check-in follows the booking.
  const walkIn = params.get('source') === 'walk_in';
  const preselected = useRef(false);

  const [step, setStep] = useState(prefilled ? 1 : 0);
  const [arrival, setArrival] = useState(prefilled ? preArrival : today);
  const [departure, setDeparture] = useState(prefilled ? preDeparture : addDays(today, walkIn ? 1 : 2));
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  const [lines, setLines] = useState<Line[]>([]);
  const [planByType, setPlanByType] = useState<Record<string, string | null>>({});
  const [guest, setGuest] = useState<GuestRecord | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [extras, setExtras] = useState<ExtraRow[]>([]);
  const [draftExtra, setDraftExtra] = useState<ExtraRow>({ name: '', quantity: 1, unitPrice: '', mode: 'per_stay' });
  const [discountType, setDiscountType] = useState<'none' | 'percent' | 'fixed'>('none');
  const [discountValue, setDiscountValue] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const options = useOffered();
  const [chosenSource, setSource] = useState<BookingSource>(walkIn ? 'walk_in' : 'direct');
  const source = options.bookingSources.includes(chosenSource) ? chosenSource : options.bookingSources[0]!;
  const [groupName, setGroupName] = useState('');
  const [notes, setNotes] = useState('');
  const [depositAmount, setDepositAmount] = useState('');
  const [received, setReceived] = useState(false);
  const [chosenMethod, setMethod] = useState<PaymentMethod>('card');
  const method = options.paymentMethods.includes(chosenMethod) ? chosenMethod : options.paymentMethods[0]!;
  const [reference, setReference] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const nights = Math.max(0, daysBetween(arrival, departure));
  const datesOk = Boolean(arrival && departure) && arrival < departure && nights <= 365;
  const availability = useAvailability(propertyId, { arrival, departure, adults, children }, datesOk && step >= 1);
  const types = useMemo(() => availability.data?.types ?? [], [availability.data]);
  const typeById = useMemo(() => new Map(types.map((x) => [x.unitTypeId, x])), [types]);

  const discount = useMemo(() => {
    if (discountType === 'none') return null;
    const value = discountType === 'percent' ? parsePercent(discountValue) : parseAed(discountValue);
    if (value == null || value === 0) return null;
    return { type: discountType, value, reason: discountReason };
  }, [discountType, discountValue, discountReason]);
  const extrasParsed = useMemo(
    () => extras.map((e) => ({ name: e.name, quantity: e.quantity, unitPrice: parseAed(e.unitPrice) ?? 0, mode: e.mode })),
    [extras],
  );
  const discountInvalid = discountType !== 'none' && discountValue !== '' && (discountType === 'percent' ? (parsePercent(discountValue) ?? Infinity) > 10_000 || parsePercent(discountValue) == null : parseAed(discountValue) == null);

  const quoteInput = useMemo<QuoteBookingInput | null>(() => {
    if (!datesOk || lines.length === 0 || discountInvalid) return null;
    const rates = lines.map((l) => parseAed(l.customRate));
    if (rates.some((r) => r == null)) return null;
    return {
      arrival,
      departure,
      units: lines.map((l, i) => ({ unitId: l.unitId, ratePlanId: l.ratePlanId, adults: l.adults, children: l.children, customRate: l.customRate.trim() === '' ? null : (rates[i] ?? null) })),
      extras: extrasParsed,
      discount,
    };
  }, [datesOk, lines, arrival, departure, extrasParsed, discount, discountInvalid]);
  const quote = useQuote(propertyId, quoteInput);
  const unitNames = useMemo(() => Object.fromEntries(lines.map((l) => [l.unitId, l.unitName])), [lines]);
  const total = quote.data?.breakdown.grandTotal ?? 0;
  const quoteProblem = quote.isError ? message(quote.error) : null;
  const conflicts = quote.data?.conflicts ?? [];

  // Changing the stay invalidates the chosen units: they were free for other dates.
  const stayKey = `${arrival}|${departure}|${adults}|${children}`;
  useEffect(() => {
    setLines([]);
  }, [stayKey]);

  const create = useBookingMutation((input: Parameters<typeof bookingsApi.create>[1]) => bookingsApi.create(propertyId, input));

  const depositFils = parseAed(depositAmount);
  const steps = [t('steps.stay'), t('steps.units'), t('steps.guest'), t('steps.pricing'), t('steps.confirm')];
  const canNext = [
    datesOk && adults >= 1,
    lines.length > 0,
    Boolean(guest) && (!guest?.blacklisted || acknowledged),
    Boolean(quote.data) && !quoteProblem && conflicts.length === 0,
    depositFils != null && depositFils <= total && Boolean(quote.data),
  ][step]!;

  const toggleUnit = (type: AvailabilityType, unit: AvailabilityType['freeUnits'][number]) => {
    setLines((prev) => {
      if (prev.some((l) => l.unitId === unit.id)) return prev.filter((l) => l.unitId !== unit.id);
      const planId = type.plans.some((p) => p.ratePlanId === (planByType[type.unitTypeId] ?? type.plans[0]?.ratePlanId)) ? (planByType[type.unitTypeId] ?? type.plans[0]?.ratePlanId ?? null) : (type.plans[0]?.ratePlanId ?? null);
      return [
        ...prev,
        {
          unitId: unit.id,
          unitName: unit.name,
          unitTypeId: type.unitTypeId,
          ratePlanId: planId,
          adults: Math.min(adults, unit.maxAdults),
          children: Math.min(children, unit.maxChildren),
          customRate: '',
          maxAdults: unit.maxAdults,
          maxChildren: unit.maxChildren,
        },
      ];
    });
  };
  useEffect(() => {
    if (!preUnit || preselected.current || types.length === 0) return;
    for (const type of types) {
      const unit = type.freeUnits.find((u) => u.id === preUnit);
      if (unit) {
        preselected.current = true;
        toggleUnit(type, unit);
        return;
      }
    }
  }, [types, preUnit]);
  const patchLine = (unitId: string, patch: Partial<Line>) => setLines((prev) => prev.map((l) => (l.unitId === unitId ? { ...l, ...patch } : l)));

  const confirm = () => {
    if (!guest || !quoteInput || depositFils == null) return;
    setProblem(null);
    create.mutate(
      {
        ...quoteInput,
        guestId: guest.id,
        source,
        deposit: { amount: depositFils, received: received && depositFils > 0 ? { method, reference } : null },
        notes,
        groupName: lines.length > 1 ? groupName : '',
        acknowledgeBlacklist: acknowledged,
      },
      {
        onSuccess: (b) => {
          toast({ title: t('created', { number: b.confirmationNo }), tone: 'success' });
          router.push(`${propertyPath(slug, `bookings/${b.id}`)}${walkIn && b.arrival === today ? '?checkIn=1' : ''}`);
        },
        onError: (e) => {
          setProblem(message(e));
          if (e instanceof ApiError && e.status === 409) setStep(1);
        },
      },
    );
  };

  const addExtra = () => {
    if (!draftExtra.name.trim() || parseAed(draftExtra.unitPrice) == null) return;
    setExtras((prev) => [...prev, { ...draftExtra, name: draftExtra.name.trim() }]);
    setDraftExtra({ name: '', quantity: 1, unitPrice: '', mode: 'per_stay' });
  };

  const guestCount = lines.reduce((s, l) => s + l.adults + l.children, 0);

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <Stepper steps={steps} current={step} className="mb-8" />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {step === 0 ? (
            <Card className="space-y-6">
              <CardTitle>{t('stay.title')}</CardTitle>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('stay.arrival')}>
                  {(p) => (
                    <DatePicker
                      {...p}
                      value={arrival}
                      min={today}
                      onChange={(v) => {
                        setArrival(v);
                        if (v && departure <= v) setDeparture(addDays(v, 1));
                      }}
                    />
                  )}
                </Field>
                <Field label={t('stay.departure')} invalid={!datesOk && Boolean(departure)}>
                  {(p) => <DatePicker {...p} value={departure} min={addDays(arrival || today, 1)} onChange={setDeparture} />}
                </Field>
                <Field label={t('stay.adults')}>
                  {(p) => <Input {...p} type="number" min={1} max={20} value={adults} onChange={(e) => setAdults(numberFrom(e.target.value, 1, 20))} />}
                </Field>
                <Field label={t('stay.children')}>
                  {(p) => <Input {...p} type="number" min={0} max={20} value={children} onChange={(e) => setChildren(numberFrom(e.target.value, 0, 20))} />}
                </Field>
              </div>
              <p className="text-small text-muted">
                {datesOk ? t('stay.summary', { nights, arrival: formatDay(arrival, locale), departure: formatDay(departure, locale) }) : t('stay.pickDates')}
              </p>
            </Card>
          ) : null}

          {step === 1 ? (
            <div className="space-y-4">
              <div>
                <h2 className="text-h2 text-ink">{t('units.title')}</h2>
                <p className="text-small text-muted">{t('units.text', { nights, adults, children })}</p>
              </div>
              {availability.isError ? <ErrorState description={message(availability.error)} /> : null}
              {availability.isPending ? (
                <div className="space-y-4">
                  <Skeleton className="h-40 w-full" />
                  <Skeleton className="h-40 w-full" />
                </div>
              ) : (
                types.map((type) => {
                  const planId = planByType[type.unitTypeId] ?? type.plans[0]?.ratePlanId ?? null;
                  const plan = type.plans.find((p) => p.ratePlanId === planId) ?? type.plans[0];
                  const soldOut = type.freeUnits.length === 0;
                  return (
                    <Card key={type.unitTypeId} className={cn('space-y-4', soldOut && 'opacity-70')}>
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <CardTitle>{type.name}</CardTitle>
                          <p className="mt-1 text-small text-muted">{t('units.freeOf', { free: type.freeUnits.length, total: type.totalUnits, occupancy: type.occupancy })}</p>
                        </div>
                        {plan ? (
                          <div className="text-end">
                            <p className={cn('text-h2', soldOut || !plan.stayOk ? 'text-faint' : 'text-ink')}><MoneyText fils={plan.total} /></p>
                            <p className="text-caption text-muted">{t('units.perNight', { amount: formatAed(Math.round(plan.total / Math.max(1, nights))) })}</p>
                          </div>
                        ) : null}
                      </div>
                      {plan && type.plans.length > 1 ? (
                        <Field label={t('units.ratePlan')}>
                          {(p) => (
                            <Select
                              {...p}
                              value={planId ?? ''}
                              onChange={(e) => {
                                const next = e.target.value || null;
                                setPlanByType((prev) => ({ ...prev, [type.unitTypeId]: next }));
                                setLines((prev) => prev.map((l) => (l.unitTypeId === type.unitTypeId ? { ...l, ratePlanId: next } : l)));
                              }}
                            >
                              {type.plans.map((pl) => (
                                <option key={pl.ratePlanId ?? 'base'} value={pl.ratePlanId ?? ''}>
                                  {pl.name} · {formatAed(pl.total)}
                                </option>
                              ))}
                            </Select>
                          )}
                        </Field>
                      ) : plan ? (
                        <p className="flex flex-wrap items-center gap-2 text-small text-muted">
                          {plan.name}
                          <Badge>{t(`meal.${plan.mealPlan}`)}</Badge>
                        </p>
                      ) : null}
                      {plan && !plan.stayOk ? (
                        <p role="alert" className="text-small text-warning">
                          {nights < plan.minStay ? t('units.minStay', { min: plan.minStay }) : t('units.maxStay', { max: plan.maxStay ?? 0 })}
                        </p>
                      ) : null}
                      {soldOut ? (
                        <p className="text-small text-muted">{t('units.soldOut')}</p>
                      ) : (
                        <div role="group" aria-label={t('units.pick', { type: type.name })} className="flex flex-wrap gap-2">
                          {type.freeUnits.map((u) => {
                            const on = lines.some((l) => l.unitId === u.id);
                            return (
                              <button
                                key={u.id}
                                type="button"
                                aria-pressed={on}
                                disabled={plan ? !plan.stayOk : false}
                                onClick={() => toggleUnit(type, u)}
                                className={cn(
                                  'inline-flex items-center gap-2 rounded-full px-4 py-2 text-small transition-colors duration-fast ease-standard disabled:opacity-50',
                                  on ? 'bg-ink text-bg' : 'bg-surface-2 text-ink hover:bg-surface-3',
                                )}
                              >
                                {on ? <Check className="size-4" aria-hidden /> : null}
                                {u.name}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </Card>
                  );
                })
              )}
            </div>
          ) : null}

          {step === 2 ? (
            <Card className="space-y-4">
              <CardTitle>{t('guest.title')}</CardTitle>
              <GuestPicker guest={guest} onChange={setGuest} acknowledged={acknowledged} onAcknowledge={setAcknowledged} canCreate={can('guests.manage')} />
            </Card>
          ) : null}

          {step === 3 ? (
            <div className="space-y-6">
              <Card className="space-y-5">
                <CardTitle>{t('pricing.unitsTitle')}</CardTitle>
                {lines.map((l) => {
                  const type = typeById.get(l.unitTypeId);
                  return (
                    <div key={l.unitId} className="space-y-4 rounded-card bg-surface-2 p-4">
                      <p className="text-body-strong text-ink">{l.unitName} <span className="text-small text-muted">{type?.name}</span></p>
                      <div className="grid gap-4 sm:grid-cols-4">
                        <Field label={t('pricing.ratePlan')} className="sm:col-span-2">
                          {(p) => (
                            <Select {...p} className="bg-surface" value={l.ratePlanId ?? ''} onChange={(e) => patchLine(l.unitId, { ratePlanId: e.target.value || null })}>
                              {(type?.plans ?? []).map((pl) => (
                                <option key={pl.ratePlanId ?? 'base'} value={pl.ratePlanId ?? ''} disabled={!pl.stayOk}>
                                  {pl.name} · {t(`meal.${pl.mealPlan}`)}
                                </option>
                              ))}
                            </Select>
                          )}
                        </Field>
                        <Field label={t('pricing.adults')}>
                          {(p) => <Input {...p} className="bg-surface" type="number" min={1} max={l.maxAdults} value={l.adults} onChange={(e) => patchLine(l.unitId, { adults: numberFrom(e.target.value, 1, l.maxAdults) })} />}
                        </Field>
                        <Field label={t('pricing.children')}>
                          {(p) => <Input {...p} className="bg-surface" type="number" min={0} max={l.maxChildren} value={l.children} onChange={(e) => patchLine(l.unitId, { children: numberFrom(e.target.value, 0, l.maxChildren) })} />}
                        </Field>
                      </div>
                      <Field label={t('pricing.customRate')} hint={t('pricing.customRateHint')} invalid={parseAed(l.customRate) == null}>
                        {(p) => <Input {...p} dir="ltr" inputMode="decimal" value={l.customRate} onChange={(e) => patchLine(l.unitId, { customRate: e.target.value })} placeholder="0.00" className="max-w-48 bg-surface" />}
                      </Field>
                    </div>
                  );
                })}
              </Card>

              <Card className="space-y-4">
                <CardTitle>{t('pricing.extrasTitle')}</CardTitle>
                {extras.length > 0 ? (
                  <ul className="divide-y divide-default">
                    {extras.map((e, i) => (
                      <li key={`${e.name}-${i}`} className="flex items-center justify-between gap-4 py-3 text-small">
                        <span className="text-ink">{t('pricing.extraRow', { name: e.name, quantity: e.quantity, mode: t(`pricing.modes.${e.mode}`) })}</span>
                        <span className="flex items-center gap-3">
                          <span className="tabular-nums text-muted">{formatAed(parseAed(e.unitPrice) ?? 0)}</span>
                          <button type="button" aria-label={t('pricing.removeExtra', { name: e.name })} className="rounded-full p-1.5 text-faint hover:bg-surface-2 hover:text-danger" onClick={() => setExtras((prev) => prev.filter((_, j) => j !== i))}>
                            <Trash2 className="size-4" aria-hidden />
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-small text-muted">{t('pricing.noExtras')}</p>
                )}
                <div className="grid grid-cols-6 items-end gap-3">
                  <Field label={t('pricing.extraName')} className="col-span-6 sm:col-span-3">{(p) => <Input {...p} value={draftExtra.name} onChange={(e) => setDraftExtra((d) => ({ ...d, name: e.target.value }))} placeholder={t('pricing.extraPlaceholder')} />}</Field>
                  <Field label={t('pricing.extraQuantity')} className="col-span-2 sm:col-span-1">{(p) => <Input {...p} type="number" min={1} max={99} value={draftExtra.quantity} onChange={(e) => setDraftExtra((d) => ({ ...d, quantity: numberFrom(e.target.value, 1, 99) }))} />}</Field>
                  <Field label={t('pricing.extraPrice')} invalid={parseAed(draftExtra.unitPrice) == null} className="col-span-4 sm:col-span-2">{(p) => <Input {...p} dir="ltr" inputMode="decimal" value={draftExtra.unitPrice} onChange={(e) => setDraftExtra((d) => ({ ...d, unitPrice: e.target.value }))} placeholder="0.00" />}</Field>
                  <Field label={t('pricing.extraMode')} className="col-span-4">
                    {(p) => (
                      <Select {...p} value={draftExtra.mode} onChange={(e) => setDraftExtra((d) => ({ ...d, mode: e.target.value as ExtraMode }))}>
                        {EXTRA_MODE_LIST.map((m) => (
                          <option key={m} value={m}>{t(`pricing.modes.${m}`)}</option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <Button variant="secondary" className="col-span-2" onClick={addExtra} disabled={!draftExtra.name.trim() || parseAed(draftExtra.unitPrice) == null}>
                    <Plus className="size-4" aria-hidden />
                    {t('pricing.addExtra')}
                  </Button>
                </div>
              </Card>

              <Card className="space-y-4">
                <CardTitle>{t('pricing.discountTitle')}</CardTitle>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label={t('pricing.discountType')}>
                    {(p) => (
                      <Select {...p} value={discountType} onChange={(e) => setDiscountType(e.target.value as typeof discountType)}>
                        <option value="none">{t('pricing.discountNone')}</option>
                        <option value="percent">{t('pricing.discountPercent')}</option>
                        <option value="fixed">{t('pricing.discountFixed')}</option>
                      </Select>
                    )}
                  </Field>
                  <Field label={discountType === 'percent' ? t('pricing.discountPercentValue') : t('pricing.discountFixedValue')} invalid={discountInvalid}>
                    {(p) => <Input {...p} dir="ltr" inputMode="decimal" disabled={discountType === 'none'} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} placeholder="0" />}
                  </Field>
                  <Field label={t('pricing.discountReason')}>
                    {(p) => <Input {...p} disabled={discountType === 'none'} value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} />}
                  </Field>
                </div>
              </Card>

              <Card className="space-y-4">
                <CardTitle>{t('pricing.detailsTitle')}</CardTitle>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('pricing.source')}>
                    {(p) => (
                      <Select {...p} value={source} onChange={(e) => setSource(e.target.value as BookingSource)}>
                        {options.bookingSources.map((s) => (
                          <option key={s} value={s}>{ts(s)}</option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  {lines.length > 1 ? (
                    <Field label={t('pricing.groupName')}>{(p) => <Input {...p} value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder={t('pricing.groupPlaceholder')} />}</Field>
                  ) : null}
                </div>
                <Field label={t('pricing.notes')}>{(p) => <Textarea {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />}</Field>
              </Card>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="space-y-6">
              <Card className="space-y-4">
                <CardTitle>{t('deposit.title')}</CardTitle>
                <p className="text-small text-muted">{t('deposit.text')}</p>
                <div className="flex flex-wrap items-end gap-3">
                  <Field label={t('deposit.amount')} invalid={depositFils == null || depositFils > total} className="w-56">
                    {(p) => <Input {...p} dir="ltr" inputMode="decimal" value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)} placeholder="0.00" />}
                  </Field>
                  <Button variant="secondary" onClick={() => setDepositAmount(String((Math.round(total * 0.3) / 100).toFixed(2)))}>{t('deposit.suggest')}</Button>
                  <Button variant="ghost" onClick={() => setDepositAmount('')}>{t('deposit.none')}</Button>
                </div>
                {depositFils != null && depositFils > total ? <p role="alert" className="text-small text-danger">{t('deposit.tooMuch')}</p> : null}
                <label className="flex items-center gap-3 text-small text-ink">
                  <Switch checked={received} onCheckedChange={setReceived} disabled={!depositFils} aria-label={t('deposit.received')} />
                  {t('deposit.received')}
                </label>
                {received && depositFils ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={t('deposit.method')}>
                      {(p) => (
                        <Select {...p} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                          {options.paymentMethods.map((m) => (
                            <option key={m} value={m}>{t(`deposit.methods.${m}`)}</option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label={t('deposit.reference')}>{(p) => <Input {...p} value={reference} onChange={(e) => setReference(e.target.value)} />}</Field>
                  </div>
                ) : null}
              </Card>

              <Card className="space-y-3">
                <CardTitle>{t('review.title')}</CardTitle>
                <dl className="grid gap-x-8 gap-y-3 text-small sm:grid-cols-2">
                  <div><dt className="text-muted">{t('review.guest')}</dt><dd className="text-ink">{guest?.firstName} {guest?.lastName}</dd></div>
                  <div><dt className="text-muted">{t('review.stay')}</dt><dd className="text-ink">{t('review.stayValue', { arrival: formatDay(arrival, locale), departure: formatDay(departure, locale), nights })}</dd></div>
                  <div><dt className="text-muted">{t('review.units')}</dt><dd className="text-ink">{lines.map((l) => l.unitName).join(', ')}</dd></div>
                  <div><dt className="text-muted">{t('review.guests')}</dt><dd className="text-ink">{t('review.guestsValue', { count: guestCount })}</dd></div>
                </dl>
                {quote.data ? (
                  <p className="text-small text-muted">{t('review.policy', { policy: t(`policy.${quote.data.terms.policy}`), days: quote.data.terms.freeUntilDays })}</p>
                ) : null}
              </Card>
              {problem ? <p role="alert" className="rounded-card bg-danger-soft p-4 text-small text-danger">{problem}</p> : null}
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-3">
            <Button variant="ghost" onClick={() => (step === 0 ? router.push(propertyPath(slug, 'bookings')) : setStep(step - 1))}>
              <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
              {step === 0 ? t('cancel') : t('back')}
            </Button>
            {step < 4 ? (
              <Button onClick={() => setStep(step + 1)} disabled={!canNext}>
                {t('next')}
                <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
              </Button>
            ) : (
              <Button onClick={confirm} loading={create.isPending} disabled={!canNext || create.isPending}>
                {t('confirm', { amount: formatAed(total) })}
              </Button>
            )}
          </div>
        </div>

        <aside aria-label={tp('title')} className="lg:sticky lg:top-6 lg:self-start">
          <Card className="space-y-4">
            <CardEyebrow>{tp('title')}</CardEyebrow>
            {lines.length === 0 ? (
              <p className="text-small text-muted">{t('aside.empty')}</p>
            ) : (
              <>
                <p className="text-small text-muted">
                  {t('aside.stay', { arrival: formatDay(arrival, locale), departure: formatDay(departure, locale), nights, units: lines.length })}
                </p>
                {quote.data ? (
                  <PriceBreakdown breakdown={quote.data.breakdown} unitNames={unitNames} />
                ) : quote.isPending ? (
                  <div className="space-y-2">
                    <Skeleton className="h-5 w-full" />
                    <Skeleton className="h-5 w-3/4" />
                    <Skeleton className="h-8 w-full" />
                  </div>
                ) : null}
                {quoteProblem ? <p role="alert" className="text-small text-danger">{quoteProblem}</p> : null}
                {conflicts.length > 0 ? <p role="alert" className="text-small text-danger">{t('aside.conflict', { units: conflicts.map((c) => c.unitName).join(', ') })}</p> : null}
                {quote.data && quote.data.terms ? (
                  <p className="text-caption text-faint">{t('aside.terms', { policy: t(`policy.${quote.data.terms.policy}`) })}</p>
                ) : null}
              </>
            )}
            {datesOk && lines.length === 0 ? <p className="text-caption text-faint">{t('aside.nights', { nights: format.number(nights) })}</p> : null}
          </Card>
        </aside>
      </div>
    </>
  );
}
