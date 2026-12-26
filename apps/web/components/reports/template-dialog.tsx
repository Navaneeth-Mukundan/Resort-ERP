'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { REGISTRATION_FIELDS } from '@resort/shared';
import type { RegistrationField } from '@resort/shared';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { useSaveRegistrationTemplate } from '@/lib/api/hooks/reports';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useReportText } from './use-report-text';

/** Which columns the guest registration file has, and in which order. */
export function TemplateDialog({ saved, onClose }: { saved: RegistrationField[]; onClose: () => void }) {
  const t = useTranslations('reports.template');
  const { word } = useReportText();
  const message = useApiErrorMessage();
  const save = useSaveRegistrationTemplate();
  const [columns, setColumns] = useState(saved);
  const unused = (Object.keys(REGISTRATION_FIELDS) as RegistrationField[]).filter((f) => !columns.includes(f));
  const move = (i: number, by: number) => {
    const next = [...columns];
    next.splice(i + by, 0, ...next.splice(i, 1));
    setColumns(next);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <ol className="mt-6 max-h-80 space-y-2 overflow-y-auto">
          {columns.map((f, i) => {
            const name = word('columns', f);
            return (
              <li key={f} className="flex items-center gap-2 rounded-panel bg-surface-2 py-1 pe-1 ps-4 text-small text-ink">
                <span className="w-6 tabular-nums text-muted">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <Button variant="ghost" size="icon" disabled={i === 0} aria-label={t('up', { name })} onClick={() => move(i, -1)}><ArrowUp className="size-4" aria-hidden /></Button>
                <Button variant="ghost" size="icon" disabled={i === columns.length - 1} aria-label={t('down', { name })} onClick={() => move(i, 1)}><ArrowDown className="size-4" aria-hidden /></Button>
                <Button variant="ghost" size="icon" disabled={columns.length === 1} aria-label={t('remove', { name })} onClick={() => setColumns(columns.filter((x) => x !== f))}><X className="size-4" aria-hidden /></Button>
              </li>
            );
          })}
        </ol>
        {unused.length > 0 ? (
          <div className="mt-5">
            <p className="mb-2 text-caption text-muted">{t('add')}</p>
            <div className="flex flex-wrap gap-2">
              {unused.map((f) => <Button key={f} variant="outline" size="sm" onClick={() => setColumns([...columns, f])}><Plus className="size-4" aria-hidden />{word('columns', f)}</Button>)}
            </div>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button
            loading={save.isPending}
            onClick={() => save.mutate({ columns }, {
              onSuccess: () => {
                toast({ title: t('saved'), tone: 'success' });
                onClose();
              },
              onError: (e) => toast({ title: message(e), tone: 'danger' }),
            })}
          >
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
