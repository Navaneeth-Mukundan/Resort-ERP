import { useTranslations } from 'next-intl';

/** Heights are a share of the chart; one bar is the solid yellow one. */
const BARS = [38, 54, 46, 70, 62, 88, 74] as const;
const ACTIVE = 5;

/** Decorative glimpse of the product: a KPI card and a small hatched bar chart. Hidden from assistive tech. */
export function ProductPeek() {
  const t = useTranslations('auth.hero.peek');
  return (
    <div aria-hidden className="pointer-events-none flex -rotate-3 flex-col gap-4 rtl:rotate-3">
      <div className="w-64 rounded-card bg-surface-2 p-5 shadow-card">
        <p className="text-small text-muted">{t('label')}</p>
        <p className="mt-1 font-display text-display text-ink">{t('value')}</p>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-surface-3">
          <div className="h-full rounded-full bg-accent" style={{ width: '82%' }} />
        </div>
      </div>
      <div className="ms-10 flex h-28 w-56 items-end gap-2 rounded-card bg-surface-2 p-4 shadow-card">
        {BARS.map((h, i) => (
          <span
            key={h}
            className={i === ACTIVE ? 'flex-1 rounded-full bg-accent' : 'flex-1 rounded-full bg-hatched'}
            style={{ height: `${h}%` }}
          />
        ))}
      </div>
    </div>
  );
}
