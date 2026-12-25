'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { FileDropzone } from './file-dropzone';

export interface IdScanValue {
  front?: File;
  back?: File;
}

export interface IdScanUploadProps {
  value: IdScanValue;
  onChange: (value: IdScanValue) => void;
  className?: string;
}

function Slot({
  side,
  file,
  onFile,
}: {
  side: 'front' | 'back';
  file?: File;
  onFile: (file?: File) => void;
}) {
  const t = useTranslations('kit.idScan');
  const label = t(side);
  const [preview, setPreview] = useState<string>();
  useEffect(() => {
    if (!file) {
      setPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <div className="space-y-2">
      <p className="text-caption text-muted">{label}</p>
      {file && preview ? (
        <div className="relative overflow-hidden rounded-panel border border-default bg-surface-2">
          <img src={preview} alt={label} className="h-40 w-full object-cover" />
          <button
            type="button"
            aria-label={t(side === 'front' ? 'removeFront' : 'removeBack')}
            onClick={() => onFile(undefined)}
            className="absolute end-2 top-2 rounded-full bg-surface p-1 text-muted shadow-card hover:text-ink"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ) : (
        <FileDropzone
          accept="image/*,application/pdf"
          label={t('upload')}
          hint={t('hint')}
          onFiles={([f]) => onFile(f)}
          className="h-40"
        />
      )}
    </div>
  );
}

/** Front and back of an Emirates ID or passport. Files go to signed-URL storage in a later step. */
export function IdScanUpload({ value, onChange, className }: IdScanUploadProps) {
  return (
    <div className={cn('grid gap-4 sm:grid-cols-2', className)}>
      <Slot side="front" file={value.front} onFile={(front) => onChange({ ...value, front })} />
      <Slot side="back" file={value.back} onFile={(back) => onChange({ ...value, back })} />
    </div>
  );
}
