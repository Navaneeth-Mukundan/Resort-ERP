'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { useExpiringDocuments, useLeaves } from '@/lib/api/hooks/employees';
import { useSession } from '@/lib/auth/session';
import { propertyPath } from '@/lib/shell/paths';
import { AttendanceTab } from './attendance-tab';
import { DirectoryTab } from './directory-tab';
import { DocumentsTab } from './documents-tab';
import { EmployeeForm } from './employee-form';
import { LeaveTab } from './leave-tab';
import { useProfilePath } from './parts';

const TABS = ['directory', 'documents', 'attendance', 'leave'] as const;
const VIEWS = { directory: DirectoryTab, documents: DocumentsTab, attendance: AttendanceTab, leave: LeaveTab };

/** Staff: the directory, documents that expire, the attendance sheet of a day and leave. The tab is in the address. */
export function EmployeesPage() {
  const t = useTranslations('employees');
  const router = useRouter();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const path = useProfilePath();
  const params = useSearchParams();
  const [adding, setAdding] = useState(false);
  const sees = can('employees.view');
  const documents = can('employees.documents.view');
  const tabs = TABS.filter((x) => x !== 'documents' || documents);
  const tab = tabs.find((x) => x === params.get('tab')) ?? 'directory';
  const counts = {
    documents: useExpiringDocuments(propertyId, documents && Boolean(propertyId)).data?.length ?? 0,
    leave: useLeaves({ propertyId, status: 'pending', page: 1, pageSize: 50, sort: 'from:asc' }, sees && Boolean(propertyId)).data?.meta.total ?? 0,
  };
  const View = VIEWS[tab];
  if (!sees) return <ErrorState description={t('noAccess')} />;
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} actions={can('employees.manage') ? <Button onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden />{t('add')}</Button> : null} />
      <div className="mb-6 overflow-x-auto">
        <SegmentedControl
          aria-label={t('tabsLabel')}
          value={tab}
          onValueChange={(x) => router.replace(`${propertyPath(property?.slug ?? '', 'employees')}?tab=${x}`, { scroll: false })}
          options={tabs.map((x) => ({ value: x, label: (x === 'documents' || x === 'leave') && counts[x] > 0 ? t(`tabs.${x}Count`, { count: counts[x] }) : t(`tabs.${x}`) }))}
        />
      </div>
      {propertyId ? <View key={propertyId} propertyId={propertyId} /> : null}
      {adding ? <EmployeeForm onClose={() => setAdding(false)} onSaved={(e) => router.push(path(e.id))} /> : null}
    </>
  );
}
