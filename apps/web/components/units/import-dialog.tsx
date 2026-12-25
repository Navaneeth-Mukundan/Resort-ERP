'use client';

import { useTranslations } from 'next-intl';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ImportFlow } from './import-flow';

export function ImportDialog({ propertyId, open, onOpenChange }: { propertyId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('unitImport');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-dvh max-w-3xl overflow-y-auto">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription className="sr-only">{t('description')}</DialogDescription>
        {/* The flow is remounted on every open, so it always starts at the upload step. */}
        {open ? <div className="mt-6"><ImportFlow propertyId={propertyId} onClose={() => onOpenChange(false)} /></div> : null}
      </DialogContent>
    </Dialog>
  );
}
