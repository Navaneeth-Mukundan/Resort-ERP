'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation } from '@tanstack/react-query';
import { BedDouble, CalendarClock, ContactRound, Download, Upload, Users, Wallet } from 'lucide-react';
import { IMPORT_PERMISSIONS } from '@resort/shared';
import type { Permission } from '@resort/shared';
import { ImportDialog } from '@/components/imports/import-dialog';
import { ListRow } from '@/components/kit/list-row';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { importsApi } from '@/lib/api/hooks/imports';
import type { DataKind } from '@/lib/api/hooks/imports';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { todayString } from '@/lib/dates';
import { saveFile } from '@/lib/save-file';

const KINDS: { kind: DataKind; icon: typeof Users }[] = [
  { kind: 'units', icon: BedDouble },
  { kind: 'guests', icon: Users },
  { kind: 'bookings', icon: CalendarClock },
  { kind: 'expenses', icon: Wallet },
  { kind: 'employees', icon: ContactRound },
];
type Can = (permission: Permission) => boolean;
const mayImport = (kind: DataKind, can: Can) => (kind === 'units' ? can('units.manage') : IMPORT_PERMISSIONS[kind].every(can));
export const canSeeData = (can: Can): boolean => can('org.manage') || KINDS.some((k) => mayImport(k.kind, can));

/** Settings, Import and export: Excel files in, one file for each kind; and everything of the organization out. */
export function DataSettings() {
  const t = useTranslations('settings.data');
  const tk = useTranslations('dataImport.kinds');
  const message = useApiErrorMessage();
  const { can } = useSession();
  const propertyId = useCurrentProperty()?.id ?? '';
  const [open, setOpen] = useState<DataKind | null>(null);
  const exportAll = useMutation({
    mutationFn: async () => saveFile(`resort-export-${todayString()}.xlsx`, await importsApi.exportAll()),
    onSuccess: () => toast({ title: t('exported'), tone: 'success' }),
    onError: (e) => toast({ title: message(e), tone: 'danger' }),
  });
  const kinds = KINDS.filter((k) => mayImport(k.kind, can));
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="space-y-gutter">
        {kinds.length > 0 ? (
          <Card>
            <CardTitle>{t('import')}</CardTitle>
            <p className="mt-1 text-small text-muted">{t('importText')}</p>
            <ul className="mt-3 divide-y divide-default">
              {kinds.map(({ kind, icon: Icon }) => (
                <ListRow
                  key={kind}
                  leading={<Icon className="size-4" aria-hidden />}
                  title={tk(`${kind}.name`)}
                  subtitle={tk(`${kind}.short`)}
                  trailing={<Button variant="secondary" size="sm" aria-label={tk(`${kind}.title`)} onClick={() => setOpen(kind)}><Upload className="size-4" aria-hidden />{t('start')}</Button>}
                />
              ))}
            </ul>
          </Card>
        ) : null}
        {can('org.manage') ? (
          <Card className="space-y-4">
            <div>
              <CardTitle>{t('export')}</CardTitle>
              <p className="mt-1 text-small text-muted">{t('exportText')}</p>
            </div>
            <Button variant="secondary" loading={exportAll.isPending} onClick={() => exportAll.mutate()}>
              {exportAll.isPending ? null : <Download className="size-4" aria-hidden />}
              {exportAll.isPending ? t('exporting') : t('exportAll')}
            </Button>
          </Card>
        ) : null}
      </div>
      {open ? <ImportDialog propertyId={propertyId} kind={open} open onOpenChange={(o) => !o && setOpen(null)} /> : null}
    </>
  );
}
