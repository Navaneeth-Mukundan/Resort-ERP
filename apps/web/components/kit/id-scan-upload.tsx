'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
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
  label,
  file,
  onFile,
}: {
  label: string;
  file?: File;
  onFile: (file?: File) => void;
}) {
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
            aria-label={`Remove ${label}`}
            onClick={() => onFile(undefined)}
            className="absolute end-2 top-2 rounded-full bg-surface p-1 text-muted shadow-card hover:text-ink"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ) : (
        <FileDropzone
          accept="image/*,application/pdf"
          label="Upload or scan"
          hint="Emirates ID or passport"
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
      <Slot label="Front side" file={value.front} onFile={(front) => onChange({ ...value, front })} />
      <Slot label="Back side" file={value.back} onFile={(back) => onChange({ ...value, back })} />
    </div>
  );
}
