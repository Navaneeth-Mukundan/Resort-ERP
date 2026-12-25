import type { ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';

export function FormBanner({ children, tone = 'danger' }: { children: ReactNode; tone?: 'danger' | 'success' }) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={
        tone === 'danger'
          ? 'flex items-start gap-3 rounded-panel bg-danger-soft p-4 text-small text-danger'
          : 'flex items-start gap-3 rounded-panel bg-success-soft p-4 text-small text-success'
      }
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>{children}</p>
    </div>
  );
}
