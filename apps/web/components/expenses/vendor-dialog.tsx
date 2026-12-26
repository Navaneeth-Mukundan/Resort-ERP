'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { isIban } from '@resort/shared';
import type { VendorInput, VendorRecord } from '@resort/shared';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { expensesApi, useExpenseCategories, useExpenseMutation } from '@/lib/api/hooks/expenses';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { CategoryOptions, isNameTaken } from './parts';

const EMPTY = { name: '', trn: '', contactName: '', phone: '', email: '', bankName: '', accountName: '', iban: '', categoryId: null as string | null, active: true };

export interface VendorDialogProps {
  propertyId: string;
  vendor?: VendorRecord;
  onSaved?: (vendor: VendorRecord) => void;
  onClose: () => void;
}

export function VendorDialog({ propertyId, vendor, onSaved, onClose }: VendorDialogProps) {
  const t = useTranslations('expenses.vendor');
  const message = useApiErrorMessage();
  const categories = useExpenseCategories(propertyId).data ?? [];
  const { name, trn, contactName, phone, email, bankName, accountName, iban, categoryId, active } = vendor ?? EMPTY;
  const [v, setV] = useState({ name, trn, contactName, phone, email, bankName, accountName, iban, categoryId, active });
  const [touched, setTouched] = useState(false);
  const bad = {
    name: !v.name.trim(),
    trn: v.trn.trim() !== '' && !/^\d{15}$/.test(v.trn.trim()),
    iban: v.iban.trim() !== '' && !isIban(v.iban.replace(/\s+/g, '').toUpperCase()),
    email: v.email.trim() !== '' && !/^\S+@\S+\.\S+$/.test(v.email.trim()),
  };
  const save = useExpenseMutation((input: VendorInput) => (vendor ? expensesApi.updateVendor(propertyId, vendor.id, input) : expensesApi.createVendor(propertyId, input)));
  const text = (key: 'name' | 'trn' | 'contactName' | 'phone' | 'email' | 'bankName' | 'accountName' | 'iban', opts: { ltr?: boolean; max: number; hint?: string; type?: string; className?: string }) => (
    <Field label={t(key)} invalid={touched && key in bad && bad[key as keyof typeof bad]} {...(opts.hint ? { hint: opts.hint } : {})} {...(opts.className ? { className: opts.className } : {})}>
      {(p) => <Input {...p} type={opts.type ?? 'text'} {...(opts.ltr ? { dir: 'ltr' as const } : {})} maxLength={opts.max} value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} />}
    </Field>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{vendor ? t('editTitle') : t('title')}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          {text('name', { max: 80 })}
          <Field label={t('category')} hint={t('categoryHint')}>
            {(p) => (
              <Select {...p} value={v.categoryId ?? ''} onChange={(e) => setV({ ...v, categoryId: e.target.value || null })}>
                <option value="">{t('noCategory')}</option>
                <CategoryOptions categories={categories} keep={vendor?.categoryId ?? undefined} />
              </Select>
            )}
          </Field>
          {text('trn', { max: 15, ltr: true, hint: t('trnHint') })}
          {text('contactName', { max: 80 })}
          {text('phone', { max: 40, ltr: true, type: 'tel' })}
          {text('email', { max: 200, ltr: true, type: 'email' })}
          {text('bankName', { max: 80 })}
          {text('accountName', { max: 120 })}
          {text('iban', { max: 42, ltr: true, hint: t('ibanHint'), className: 'sm:col-span-2' })}
          {vendor ? (
            <label className="flex items-center gap-3 text-small text-ink sm:col-span-2">
              <Switch checked={v.active} onCheckedChange={(active) => setV({ ...v, active })} />
              {t('active')}
            </label>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button
            loading={save.isPending}
            onClick={() => {
              setTouched(true);
              if (Object.values(bad).some(Boolean)) return;
              save.mutate(v, {
                onSuccess: (saved) => {
                  toast({ title: t('saved', { name: saved.name }), tone: 'success' });
                  onSaved?.(saved);
                  onClose();
                },
                onError: (e) => toast({ title: isNameTaken(e) ? t('taken') : message(e), tone: 'danger' }),
              });
            }}
          >
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
