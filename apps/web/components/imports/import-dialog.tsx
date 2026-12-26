'use client';

import { useTranslations } from 'next-intl';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { DataKind } from '@/lib/api/hooks/imports';
import { ImportFlow } from './import-flow';

export function ImportDialog({ propertyId, kind, open, onOpenChange }: { propertyId: string; kind: DataKind; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations(`dataImport.kinds.${kind}`);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription className="sr-only">{t('text')}</DialogDescription>
        {/* The flow is remounted on every open, so it always starts at the upload step. */}
        {open ? <div className="mt-6"><ImportFlow propertyId={propertyId} kind={kind} onClose={() => onOpenChange(false)} /></div> : null}
      </DialogContent>
    </Dialog>
  );
}
