'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Danger variant: the user must type `confirmText` exactly to enable the button. */
  danger?: boolean;
  confirmText?: string;
  loading?: boolean;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  danger = false,
  confirmText,
  loading,
  onConfirm,
}: ConfirmDialogProps) {
  const t = useTranslations('kit.confirm');
  const [typed, setTyped] = useState('');
  const needsTyping = danger && Boolean(confirmText);
  const ready = !needsTyping || typed === confirmText;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setTyped('');
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        {needsTyping ? (
          <div className="mt-4 space-y-2">
            <label htmlFor="confirm-typed" className="text-small text-muted">
              {t.rich('typeToConfirm', {
                text: confirmText ?? '',
                strong: (chunks) => <span className="text-body-strong text-ink">{chunks}</span>,
              })}
            </label>
            <Input
              id="confirm-typed"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
            />
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {cancelLabel ?? t('cancel')}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            disabled={!ready}
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel ?? t('confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
