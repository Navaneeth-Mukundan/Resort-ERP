'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { FileSpreadsheet, X } from 'lucide-react';
import type { PropertyRecord } from '@resort/shared';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { AddUnitsForm } from '@/components/units/add-units-form';
import { ImportDialog } from '@/components/imports/import-dialog';
import { propertiesApi, usePropertyMutation, useUnitTypes, useUnits } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';

export function UnitsStep({ property }: { property: PropertyRecord }) {
  const t = useTranslations('properties.wizard.units');
  const ti = useTranslations('units');
  const message = useApiErrorMessage();
  const types = useUnitTypes(property.id);
  const units = useUnits(property.id);
  const remove = usePropertyMutation((id: string) => propertiesApi.removeUnit(property.id, id));
  const [importing, setImporting] = useState(false);

  const typeName = new Map((types.data ?? []).map((r) => [r.id, r.name]));
  const rows = units.data ?? [];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-xl text-body text-muted">{t('text')}</p>
        <Button variant="outline" size="sm" onClick={() => setImporting(true)}>
          <FileSpreadsheet className="size-4" aria-hidden />
          {ti('import')}
        </Button>
      </div>
      <AddUnitsForm propertyId={property.id} />
      <ImportDialog propertyId={property.id} kind="units" open={importing} onOpenChange={setImporting} />
      {rows.length === 0 ? (
        <p className="text-small text-muted">{t('empty')}</p>
      ) : (
        <section aria-label={t('listTitle', { count: property.unitCount || rows.length })}>
          <h3 className="mb-3 text-h2 text-ink">{t('listTitle', { count: property.unitCount || rows.length })}</h3>
          <ul className="flex flex-wrap gap-2">
            {rows.map((u) => (
              <li key={u.id} className="flex items-center gap-1 rounded-full bg-surface-2 py-1 pe-1 ps-4 text-small text-ink">
                <span>{t('chip', { name: u.name, type: typeName.get(u.unitTypeId) ?? '' })}</span>
                <button
                  type="button"
                  aria-label={t('remove', { name: u.name })}
                  onClick={() => remove.mutate(u.id, { onError: (e) => toast({ title: message(e), tone: 'danger' }) })}
                  className="rounded-full p-1.5 text-faint hover:bg-surface-3 hover:text-ink"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
