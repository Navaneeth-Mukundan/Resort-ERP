'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Star, Trash2 } from 'lucide-react';
import type { PropertyRecord } from '@resort/shared';
import { FileDropzone } from '@/components/kit/file-dropzone';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { propertiesApi, usePropertyMutation } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';

export function PhotosStep({ property }: { property: PropertyRecord }) {
  const t = useTranslations('properties.wizard.photos');
  const message = useApiErrorMessage();
  const [uploading, setUploading] = useState<string[]>([]);
  const upload = usePropertyMutation((file: File) => propertiesApi.addPhoto(property.id, file));
  const order = usePropertyMutation((ids: string[]) => propertiesApi.orderPhotos(property.id, ids));
  const remove = usePropertyMutation((fileId: string) => propertiesApi.removePhoto(property.id, fileId));

  async function addFiles(files: File[]) {
    // One after another: the order they were chosen in is the order they appear in.
    for (const file of files) {
      setUploading((list) => [...list, file.name]);
      try {
        await upload.mutateAsync(file);
      } catch (e) {
        toast({ title: message(e), tone: 'danger' });
      } finally {
        setUploading((list) => list.filter((n) => n !== file.name));
      }
    }
  }

  const makeCover = (id: string) =>
    order.mutate([id, ...property.photos.filter((p) => p.id !== id).map((p) => p.id)], { onError: (e) => toast({ title: message(e), tone: 'danger' }) });

  return (
    <div className="space-y-6">
      <p className="text-body text-muted">{t('text')}</p>
      <FileDropzone multiple accept="image/jpeg,image/png,image/webp" label={t('drop')} hint={t('hint')} onFiles={(files) => void addFiles(files)} />
      {uploading.map((name) => (
        <p key={name} role="status" className="text-small text-muted">{t('uploading', { name })}</p>
      ))}
      {property.photos.length === 0 && uploading.length === 0 ? (
        <p className="text-small text-muted">{t('empty')}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-gutter md:grid-cols-3">
          {property.photos.map((photo, index) => (
            <li key={photo.id} className="overflow-hidden rounded-panel bg-surface-2">
              <div className="relative aspect-video">
                <img src={photo.url} alt={t('alt', { index: index + 1, name: property.name })} className="size-full object-cover" />
                {photo.isCover ? (
                  <span className="absolute start-2 top-2 rounded-full bg-surface px-3 py-1 text-caption text-ink shadow-card">{t('cover')}</span>
                ) : null}
              </div>
              <div className="flex items-center justify-between gap-2 p-2">
                {photo.isCover ? (
                  <span />
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => makeCover(photo.id)}>
                    <Star className="size-4" aria-hidden />
                    {t('makeCover')}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('remove')}
                  onClick={() => remove.mutate(photo.id, { onError: (e) => toast({ title: message(e), tone: 'danger' }) })}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
