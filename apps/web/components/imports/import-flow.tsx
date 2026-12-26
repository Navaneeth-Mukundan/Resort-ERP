'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, FileSpreadsheet } from 'lucide-react';
import { IMPORT_COLUMNS, IMPORT_CREATES, IMPORT_FIELDS, IMPORT_REQUIRED, MAX_IMPORT_ROWS } from '@resort/shared';
import type { ImportOutcome, ImportSheet } from '@resort/shared';
import { Stepper } from '@/components/kit/stepper';
import { FileDropzone } from '@/components/kit/file-dropzone';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/input';
import { importsApi, useImportMutation } from '@/lib/api/hooks/imports';
import type { DataKind } from '@/lib/api/hooks/imports';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { saveFile } from '@/lib/save-file';
import { cn } from '@/lib/utils';

type Step = 'upload' | 'map' | 'review' | 'done';
const STEPS: Step[] = ['upload', 'map', 'review', 'done'];

const csvCell = (v: string | number): string => `"${String(v).replace(/"/g, '""')}"`;

const columnsOf = (kind: DataKind): { key: string; required: boolean }[] =>
  kind === 'units' ? IMPORT_FIELDS.map((key) => ({ key, required: IMPORT_REQUIRED.includes(key) })) : IMPORT_COLUMNS[kind].map((c) => ({ key: c.key, required: c.required ?? false }));

/** Excel import: download the template, upload, match columns, check every row (dry run), then import. */
export function ImportFlow({ propertyId, kind, onClose }: { propertyId: string; kind: DataKind; onClose: () => void }) {
  const t = useTranslations('dataImport');
  const tk = useTranslations(`dataImport.kinds.${kind}`);
  const tf = useTranslations(`dataImport.columns.${kind}`);
  const columns = columnsOf(kind);
  const creates = kind === 'units' || IMPORT_CREATES.includes(kind);
  const message = useApiErrorMessage();
  const [step, setStep] = useState<Step>('upload');
  const [reading, setReading] = useState<string | null>(null);
  const [sheet, setSheet] = useState<ImportSheet | null>(null);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [createMissing, setCreateMissing] = useState(false);
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [onlyErrors, setOnlyErrors] = useState(true);
  const [result, setResult] = useState<ImportOutcome | null>(null);

  const check = useImportMutation((dryRun: boolean) => importsApi.run(propertyId, kind, { mapping, rows: sheet?.rows ?? [], dryRun, createMissing, skipInvalid }));

  const mappedOk = columns.every((c) => !c.required || mapping[c.key] !== undefined);
  const stepIndex = STEPS.indexOf(step);

  async function downloadTemplate() {
    try {
      const file = await importsApi.template(propertyId, kind);
      const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
      saveFile(file.filename, bytes, file.contentType);
      toast({ title: t('templateSaved'), tone: 'success' });
    } catch (e) {
      toast({ title: message(e), tone: 'danger' });
    }
  }

  async function onFile(files: File[]) {
    const file = files[0];
    if (!file) return;
    setReading(file.name);
    try {
      const parsed = await importsApi.parse(propertyId, kind, file);
      setSheet(parsed);
      setMapping(parsed.suggested);
      setStep('map');
    } catch (e) {
      toast({ title: e && typeof e === 'object' && 'code' in e && e.code === 'unsupported_media_type' ? t('parseFailed') : message(e), tone: 'danger' });
    } finally {
      setReading(null);
    }
  }

  async function dryRun() {
    try {
      const res = await check.mutateAsync(true);
      setResult(res);
      setSkipInvalid(false);
      setStep('review');
    } catch (e) {
      toast({ title: message(e), tone: 'danger' });
    }
  }

  async function runImport() {
    try {
      const res = await check.mutateAsync(false);
      setResult(res);
      setStep('done');
    } catch (e) {
      toast({ title: message(e), tone: 'danger' });
    }
  }

  function downloadErrors() {
    if (!result) return;
    const lines = [['Row', 'Name', 'Detail', 'Problems'].map(csvCell).join(',')];
    for (const r of result.rows.filter((x) => !x.ok)) lines.push([r.row, r.name, r.detail, r.errors.join('; ')].map(csvCell).join(','));
    // The byte-order mark makes Excel read the file as UTF-8.
    saveFile(`${kind}-import-errors.csv`, `\uFEFF${lines.join('\r\n')}`, 'text/csv;charset=utf-8');
  }

  const sample = (field: string): string => {
    const index = mapping[field];
    if (index === undefined || !sheet) return '';
    return sheet.rows.find((r) => (r[index] ?? '') !== '')?.[index] ?? '';
  };

  const shownRows = useMemo(() => (result ? result.rows.filter((r) => (onlyErrors ? !r.ok : true)).slice(0, 300) : []), [result, onlyErrors]);

  return (
    <div className="space-y-6">
      <Stepper steps={STEPS.map((s) => t(`steps.${s}`))} current={stepIndex} />

      {step === 'upload' ? (
        <div className="space-y-4">
          <p className="text-body text-muted">{tk('text')}</p>
          <Button variant="outline" onClick={() => void downloadTemplate()}>
            <Download className="size-4" aria-hidden />
            {t('downloadTemplate')}
          </Button>
          <FileDropzone
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            label={t('drop')}
            hint={t('dropHint', { max: MAX_IMPORT_ROWS })}
            onFiles={(files) => void onFile(files)}
          />
          {reading ? (
            <p role="status" className="text-small text-muted">{t('reading', { name: reading })}</p>
          ) : null}
        </div>
      ) : null}

      {step === 'map' && sheet ? (
        <div className="space-y-5">
          <div>
            <h3 className="text-h2 text-ink">{t('mapTitle')}</h3>
            <p className="mt-1 text-small text-muted">{t('mapText', { rows: sheet.rows.length })}</p>
          </div>
          <ul className="divide-y divide-default rounded-panel bg-surface-2">
            {columns.map(({ key: field, required }) => {
              const id = `map-${field}`;
              const value = sample(field);
              return (
                <li key={field} className="grid items-center gap-3 p-3 sm:grid-cols-3">
                  <Label htmlFor={id} className="text-body-strong text-ink">
                    {tf(field)}
                    {required ? <span className="ms-2 text-caption text-accent-text">{t('required')}</span> : null}
                  </Label>
                  <Select
                    id={id}
                    className="bg-surface"
                    value={mapping[field] === undefined ? '' : String(mapping[field])}
                    onChange={(e) => {
                      const v = e.target.value;
                      setMapping((m) => {
                        const next = { ...m };
                        if (v === '') delete next[field];
                        else next[field] = Number(v);
                        return next;
                      });
                    }}
                  >
                    <option value="">{t('notInFile')}</option>
                    {sheet.headers.map((h, i) => (
                      <option key={`${i}-${h}`} value={i}>{h || `#${i + 1}`}</option>
                    ))}
                  </Select>
                  <span dir="ltr" className="truncate text-small text-muted">{value ? t('example', { value }) : ''}</span>
                </li>
              );
            })}
          </ul>
          {creates ? (
            <div className="flex items-center gap-2">
              <Checkbox id="create-missing" checked={createMissing} onCheckedChange={(v) => setCreateMissing(v === true)} />
              <Label htmlFor="create-missing">{t(`create.${kind as 'units' | 'employees' | 'expenses'}`)}</Label>
            </div>
          ) : null}
          {!mappedOk ? <p className="text-small text-warning">{t('needsMapping')}</p> : null}
          <div className="flex justify-between gap-2">
            <Button variant="ghost" onClick={() => setStep('upload')}>{t('back')}</Button>
            <Button onClick={() => void dryRun()} disabled={!mappedOk} loading={check.isPending}>
              {check.isPending ? t('checking') : t('check')}
            </Button>
          </div>
        </div>
      ) : null}

      {step === 'review' && result ? (
        <div className="space-y-5">
          <dl className="grid grid-cols-3 gap-3">
            {(['total', 'valid', 'invalid'] as const).map((k) => (
              <div key={k} className="rounded-panel bg-surface-2 p-4">
                <dt className="text-caption text-muted">{t(`summary.${k}`)}</dt>
                <dd className={cn('mt-1 text-h1', k === 'invalid' && result.invalid > 0 ? 'text-danger' : 'text-ink')}>{result[k]}</dd>
              </div>
            ))}
          </dl>
          <p className="text-small text-muted">{result.invalid === 0 ? t('reviewClean') : t('reviewErrors', { count: result.invalid })}</p>
          {result.created.length > 0 ? <p className="text-small text-muted">{t('createdNote', { names: result.created.join(', ') })}</p> : null}

          {result.invalid > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Checkbox id="only-errors" checked={onlyErrors} onCheckedChange={(v) => setOnlyErrors(v === true)} />
                <Label htmlFor="only-errors">{t('onlyErrors')}</Label>
              </div>
              <Button variant="outline" size="sm" onClick={downloadErrors}>
                <Download className="size-4" aria-hidden />
                {t('errorReport')}
              </Button>
            </div>
          ) : null}

          {shownRows.length > 0 ? (
            <div className="max-h-72 overflow-auto rounded-panel bg-surface-2">
              <table className="w-full text-small">
                <thead className="sticky top-0 bg-surface-2 text-muted">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start font-normal">{t('table.row')}</th>
                    <th scope="col" className="px-3 py-2 text-start font-normal">{t('table.name')}</th>
                    <th scope="col" className="px-3 py-2 text-start font-normal">{t('table.detail')}</th>
                    <th scope="col" className="px-3 py-2 text-start font-normal">{t('table.result')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shownRows.map((r) => (
                    <tr key={r.row} className="border-t border-default align-top">
                      <td className="px-3 py-2">{r.row}</td>
                      <td className="px-3 py-2">{r.name || '—'}</td>
                      <td className="px-3 py-2">{r.detail || '—'}</td>
                      <td className={cn('px-3 py-2', r.ok ? 'text-success' : 'text-danger')}>{r.ok ? t('rowOk') : r.errors.join('. ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {result.invalid > 0 ? (
            <div className="flex items-center gap-2">
              <Checkbox id="skip-invalid" checked={skipInvalid} onCheckedChange={(v) => setSkipInvalid(v === true)} />
              <Label htmlFor="skip-invalid">{t('skipInvalid')}</Label>
            </div>
          ) : null}

          <div className="flex justify-between gap-2">
            <Button variant="ghost" onClick={() => setStep('map')}>{t('back')}</Button>
            <Button onClick={() => void runImport()} disabled={result.valid === 0 || (result.invalid > 0 && !skipInvalid)} loading={check.isPending}>
              {check.isPending ? t('importing') : t('import', { count: result.valid })}
            </Button>
          </div>
        </div>
      ) : null}

      {step === 'done' && result ? (
        <div className="space-y-4 py-4 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-success-soft text-success">
            <FileSpreadsheet className="size-5" aria-hidden />
          </span>
          <p className="text-h1 text-ink">{t('doneTitle', { count: result.imported })}</p>
          {result.invalid > 0 ? <p className="text-small text-muted">{t('doneSkipped', { count: result.invalid })}</p> : null}
          {result.created.length > 0 ? <p className="text-small text-muted">{t('doneCreated', { names: result.created.join(', ') })}</p> : null}
          <Button onClick={onClose}>{t('close')}</Button>
        </div>
      ) : null}
    </div>
  );
}
