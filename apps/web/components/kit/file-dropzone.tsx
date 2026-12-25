'use client';

import { useId, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { FileUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

export interface FileDropzoneProps {
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  label?: string;
  hint?: string;
  className?: string;
}

export function FileDropzone({
  onFiles,
  accept,
  multiple = false,
  label,
  hint,
  className,
}: FileDropzoneProps) {
  const t = useTranslations('kit.fileDropzone');
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) onFiles(multiple ? files : files.slice(0, 1));
  };

  return (
    <label
      htmlFor={inputId}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={handleDrop}
      className={cn(
        'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-panel border border-dashed border-strong bg-surface-2 px-6 py-8 text-center transition-colors duration-fast ease-standard hover:border-accent hover:bg-surface-3',
        over && 'border-accent bg-surface-3',
        className,
      )}
    >
      <FileUp className="size-6 text-ink" aria-hidden />
      <span className="text-body-strong text-ink">{label ?? t('label')}</span>
      {hint ? <span className="text-caption text-faint">{hint}</span> : null}
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        className="sr-only"
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) onFiles(files);
          e.target.value = '';
        }}
      />
    </label>
  );
}
