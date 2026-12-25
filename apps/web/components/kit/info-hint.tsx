import { Info } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Tooltip } from '@/components/ui/tooltip';

/** A small "i" that explains a field or figure on hover and focus. */
export function InfoHint({ children, label }: { children: ReactNode; label?: string }) {
  const t = useTranslations('kit');
  return (
    <Tooltip content={children}>
      <button type="button" aria-label={label ?? t('moreInfo')} className="inline-flex rounded-full text-faint hover:text-ink">
        <Info className="size-4" aria-hidden />
      </button>
    </Tooltip>
  );
}
