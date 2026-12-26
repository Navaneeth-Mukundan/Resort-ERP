'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Ban, CircleCheck, CircleSlash, Clock, Plane, UserRoundMinus, UserRoundX } from 'lucide-react';
import type { AttendanceStatus, EmployeeBrief, EmployeeListItem, LeaveStatus } from '@resort/shared';
import { Avatar } from '@/components/kit/avatar';
import { ErrorState } from '@/components/kit/error-state';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import type { BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { isApiError } from '@/lib/api/errors';
import { propertyPath } from '@/lib/shell/paths';

export const isConflict = (e: unknown): boolean => isApiError(e) && e.code === 'conflict';
export const problemFields = (e: unknown): Set<string> => new Set(isApiError(e) && e.fields ? Object.keys(e.fields).map((f) => f.split('.')[0]!) : []);

/** The profile opens under the property the person is looking at, also for someone who works at another one. */
export function useProfilePath() {
  const slug = useCurrentProperty()?.slug ?? '';
  return (id: string, tab?: string): string => propertyPath(slug, `employees/${id}${tab ? `?tab=${tab}` : ''}`);
}

export function LoadError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('employees');
  return <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={onRetry}>{t('retry')}</Button>} />;
}

/** On leave today, active, suspended or left. */
export function EmployeeStatusBadge({ employee }: { employee: Pick<EmployeeListItem, 'status' | 'onLeave'> }) {
  const t = useTranslations('employees');
  if (employee.status === 'left') return <Badge><UserRoundMinus className="size-3.5 shrink-0" aria-hidden />{t('status.left')}</Badge>;
  if (employee.status === 'suspended') return <Badge tone="danger"><UserRoundX className="size-3.5 shrink-0" aria-hidden />{t('status.suspended')}</Badge>;
  if (employee.onLeave) return <Badge tone="lavender"><Plane className="size-3.5 shrink-0" aria-hidden />{t('onLeave')}</Badge>;
  return <Badge tone="success"><CircleCheck className="size-3.5 shrink-0" aria-hidden />{t('status.active')}</Badge>;
}

const LEAVE = { pending: ['warning', Clock], approved: ['success', CircleCheck], rejected: ['danger', Ban], cancelled: ['neutral', CircleSlash] } as const;
export function LeaveStatusBadge({ status }: { status: LeaveStatus }) {
  const t = useTranslations('employees.leave.status');
  const [tone, Icon] = LEAVE[status];
  return <Badge tone={tone}><Icon className="size-3.5 shrink-0" aria-hidden />{t(status)}</Badge>;
}

export const ATTENDANCE_TONES: Record<AttendanceStatus, BadgeTone> = { present: 'success', absent: 'danger', half_day: 'warning', off: 'neutral', leave: 'lavender' };

/** Expired, soon or fine, in words and color. */
export function ExpiryBadge({ days }: { days: number }) {
  const t = useTranslations('employees.expiry');
  if (days < 0) return <Badge tone="danger">{t('expired', { count: -days })}</Badge>;
  return <Badge tone={days <= 7 ? 'danger' : days <= 60 ? 'warning' : 'success'}>{days === 0 ? t('today') : days <= 60 ? t('left', { count: days }) : t('valid')}</Badge>;
}

/** Photo, name and job of an employee, linked to the profile. */
export function EmployeeLink({ employee, tab, note }: { employee: EmployeeBrief; tab?: string; note?: ReactNode }) {
  const path = useProfilePath();
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Avatar name={employee.name} {...(employee.photoUrl ? { src: employee.photoUrl } : {})} />
      <span className="min-w-0">
        <Link href={path(employee.id, tab)} className="block truncate rounded-xs text-body-strong text-ink hover:underline" onClick={(e) => e.stopPropagation()}>{employee.name}</Link>
        <span className="block truncate text-caption text-muted">{note ?? (employee.designationName || employee.departmentName)}</span>
      </span>
    </span>
  );
}
