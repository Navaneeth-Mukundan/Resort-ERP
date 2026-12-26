'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { FileText, Pencil, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { EMPLOYEE_DOCUMENT_TYPES, MAX_DOCUMENT_FILES, daysLeft, employeeDocumentSchema } from '@resort/shared';
import type { EmployeeDocumentRecord, EmployeeDocumentType, EmployeeRecord } from '@resort/shared';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { DatePicker } from '@/components/kit/date-picker';
import { FileDropzone } from '@/components/kit/file-dropzone';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { employeesApi, useEmployeeDocuments, useEmployeeMutation } from '@/lib/api/hooks/employees';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { formatDay, todayString } from '@/lib/dates';
import { ExpiryBadge, LoadError } from './parts';

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';
type Editing = { type: EmployeeDocumentType; document?: EmployeeDocumentRecord };

/** One card per document type. Opening a file asks the server for a short link, which is logged. */
export function DocumentsSection({ employee }: { employee: EmployeeRecord }) {
  const t = useTranslations('employees.documents');
  const td = useTranslations('employees.documentTypes');
  const locale = useLocale();
  const message = useApiErrorMessage();
  const canManage = employee.access.manage;
  const list = useEmployeeDocuments(employee.id, employee.access.documents);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState<{ document: EmployeeDocumentRecord; file?: { id: string; name: string } } | null>(null);
  const [viewing, setViewing] = useState<{ url: string; name: string } | null>(null);
  const remove = useEmployeeMutation(async ({ document, file }: NonNullable<typeof removing>) => {
    if (file) await employeesApi.removeFile(employee.id, document.id, file.id);
    else await employeesApi.removeDocument(employee.id, document.id);
  });
  if (list.isPending) return <Skeleton className="h-96 w-full rounded-card" />;
  if (list.isError) return <LoadError onRetry={() => void list.refetch()} />;

  const view = async (document: EmployeeDocumentRecord, file: EmployeeDocumentRecord['files'][number]) => {
    try {
      const link = await employeesApi.fileUrl(employee.id, document.id, file.id);
      if (link.mimeType === 'application/pdf') window.open(link.url, '_blank', 'noopener');
      else setViewing({ url: link.url, name: file.name });
    } catch (e) {
      toast({ title: message(e), tone: 'danger' });
    }
  };
  return (
    <div className="space-y-4">
      <p className="flex items-center gap-2 text-small text-muted"><ShieldCheck className="size-4 shrink-0" aria-hidden />{t('protected')}</p>
      <ul className="grid gap-gutter lg:grid-cols-2">
        {EMPLOYEE_DOCUMENT_TYPES.map((type) => {
          const d = list.data.find((x) => x.type === type);
          return (
            <li key={type}>
              <Card className="flex h-full flex-col gap-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <CardTitle>{td(type)}</CardTitle>
                  {!d ? <Badge>{t('missing')}</Badge> : d.expiryDate ? <ExpiryBadge days={daysLeft(d.expiryDate, todayString())} /> : <Badge>{t('noExpiry')}</Badge>}
                </div>
                {d ? (
                  <>
                    <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                      {([['number', d.number], ['issueDate', d.issueDate ? formatDay(d.issueDate, locale) : ''], ['expiryDate', d.expiryDate ? formatDay(d.expiryDate, locale) : '']] as const).map(([k, value]) => (
                        <div key={k} className="min-w-0"><dt className="text-caption text-muted">{t(k)}</dt><dd dir={k === 'number' ? 'ltr' : undefined} className="break-words text-start text-small tabular-nums text-ink">{value || '—'}</dd></div>
                      ))}
                    </dl>
                    {d.files.length > 0 ? (
                      <ul className="space-y-2">
                        {d.files.map((f) => (
                          <li key={f.id} className="flex items-center gap-2 rounded-panel bg-surface-2 py-1 pe-1 ps-4">
                            <button type="button" onClick={() => void view(d, f)} className="flex min-w-0 flex-1 items-center gap-2 rounded-xs text-start text-small text-ink hover:underline"><FileText className="size-4 shrink-0" aria-hidden /><span className="truncate">{f.name}</span></button>
                            {canManage ? <Button variant="ghost" size="icon" aria-label={t('removeFile', { name: f.name })} onClick={() => setRemoving({ document: d, file: f })}><Trash2 className="size-4" aria-hidden /></Button> : null}
                          </li>
                        ))}
                      </ul>
                    ) : <p className="text-small text-muted">{t('noFiles')}</p>}
                    {canManage ? (
                      <div className="mt-auto flex flex-wrap gap-2 border-t border-default pt-4">
                        <Button variant="secondary" size="sm" onClick={() => setEditing({ type })}><RefreshCw className="size-4" aria-hidden />{t('renew')}</Button>
                        <Button variant="ghost" size="sm" onClick={() => setEditing({ type, document: d })}><Pencil className="size-4" aria-hidden />{t('edit')}</Button>
                        <Button variant="ghost" size="sm" onClick={() => setRemoving({ document: d })}><Trash2 className="size-4" aria-hidden />{t('remove')}</Button>
                      </div>
                    ) : null}
                  </>
                ) : canManage ? <Button variant="secondary" size="sm" className="self-start" onClick={() => setEditing({ type })}><Plus className="size-4" aria-hidden />{t('add')}</Button> : null}
              </Card>
            </li>
          );
        })}
      </ul>

      {editing ? <DocumentDialog employeeId={employee.id} renews={!editing.document && list.data.some((d) => d.type === editing.type)} {...editing} onClose={() => setEditing(null)} /> : null}
      <Dialog open={viewing !== null} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="max-w-3xl">
          <DialogTitle>{viewing?.name ?? ''}</DialogTitle>
          <DialogDescription>{t('viewLogged')}</DialogDescription>
          {viewing ? <img src={viewing.url} alt={t('viewAlt', { file: viewing.name, name: employee.name })} className="mt-4 max-h-96 w-full rounded-panel bg-surface-2 object-contain" /> : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing?.file ? t('removeFileTitle', { name: removing.file.name }) : t('removeTitle', { type: removing ? td(removing.document.type) : '' })}
        description={removing?.file ? t('removeFileText') : t('removeText')}
        confirmLabel={t('remove')}
        danger
        loading={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing, {
            onSuccess: () => {
              toast({ title: t('removed'), tone: 'success' });
              setRemoving(null);
            },
            onError: (e) => toast({ title: message(e), tone: 'danger' }),
          })
        }
      />
    </div>
  );
}

/** Adds a document, replaces the current one, or corrects it. New files are sent after the details are saved. */
function DocumentDialog({ employeeId, type, document, renews, onClose }: Editing & { employeeId: string; renews: boolean; onClose: () => void }) {
  const t = useTranslations('employees.documents');
  const td = useTranslations('employees.documentTypes');
  const message = useApiErrorMessage();
  const [v, setV] = useState({ number: document?.number ?? '', issueDate: document?.issueDate ?? '', expiryDate: document?.expiryDate ?? '' });
  const [files, setFiles] = useState<File[]>([]);
  const [bad, setBad] = useState<Set<string>>(new Set());
  const [savedId, setSavedId] = useState(document?.id ?? '');
  const room = MAX_DOCUMENT_FILES - (document?.files.length ?? 0);
  const save = useEmployeeMutation(async () => {
    // A second try after a failed upload goes on with the same document instead of adding one more.
    const saved = savedId ? await employeesApi.updateDocument(employeeId, savedId, v) : await employeesApi.addDocument(employeeId, { type, ...v });
    setSavedId(saved.id);
    for (const file of files) {
      await employeesApi.addFile(employeeId, saved.id, file);
      setFiles((rest) => rest.filter((f) => f !== file));
    }
  });
  const submit = () => {
    const parsed = employeeDocumentSchema.safeParse({ type, ...v });
    if (!parsed.success) return setBad(new Set(parsed.error.issues.map((i) => String(i.path[0]))));
    save.mutate(undefined, {
      onSuccess: () => {
        toast({ title: t('saved', { type: td(type) }), tone: 'success' });
        onClose();
      },
      onError: (e) => toast({ title: message(e), tone: 'danger' }),
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{t(document ? 'editTitle' : renews ? 'renewTitle' : 'addTitle', { type: td(type) })}</DialogTitle>
        <DialogDescription>{t(document ? 'editText' : renews ? 'renewText' : 'addText')}</DialogDescription>
        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          <Field label={t('number')} className="sm:col-span-2">{(p) => <Input {...p} dir="ltr" maxLength={60} autoComplete="off" value={v.number} onChange={(e) => setV({ ...v, number: e.target.value })} />}</Field>
          <Field label={t('issueDate')} invalid={bad.has('issueDate')}>{(p) => <DatePicker {...p} clearable value={v.issueDate} onChange={(issueDate) => setV({ ...v, issueDate })} />}</Field>
          <Field label={t('expiryDate')} invalid={bad.has('expiryDate')}>{(p) => <DatePicker {...p} clearable value={v.expiryDate} onChange={(expiryDate) => setV({ ...v, expiryDate })} />}</Field>
          <div className="space-y-3 sm:col-span-2">
            {room > files.length ? <FileDropzone multiple accept={ACCEPT} label={t('drop')} hint={t('dropHint', { count: room })} className="py-5" onFiles={(more) => setFiles([...files, ...more].slice(0, room))} /> : null}
            {files.length > 0 ? (
              <ul className="space-y-2">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-panel bg-surface-2 py-1 pe-1 ps-4 text-small text-ink">
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <Button variant="ghost" size="icon" aria-label={t('removeFile', { name: f.name })} onClick={() => setFiles(files.filter((x) => x !== f))}><Trash2 className="size-4" aria-hidden /></Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button loading={save.isPending} onClick={submit}>{t('save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
