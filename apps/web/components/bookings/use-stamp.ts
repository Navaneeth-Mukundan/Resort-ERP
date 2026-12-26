import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { DEFAULT_TIMEZONE } from '@resort/shared';
import { formatDay, todayString } from '@/lib/dates';

/** A moment as `25 Dec 2026 at 15:05`, in the property's time. */
export function useStamp() {
  const t = useTranslations('bookings.detail');
  const format = useFormatter();
  const locale = useLocale();
  return (iso: string): string => {
    const d = new Date(iso);
    return t('stamp', { day: formatDay(todayString(DEFAULT_TIMEZONE, d), locale), time: format.dateTime(d, { hour: '2-digit', minute: '2-digit', timeZone: DEFAULT_TIMEZONE, hour12: false }) });
  };
}
