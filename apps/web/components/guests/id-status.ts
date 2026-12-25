import { addDays } from '@resort/shared';
import { todayString } from '@/lib/dates';

export type IdExpiryState = 'none' | 'expired' | 'soon' | 'valid';

/** An ID is "expiring soon" in the 60 days before its date, the same window the HR document tracker uses. */
export function idExpiryState(expiry: string, today = todayString()): IdExpiryState {
  if (!expiry) return 'none';
  if (expiry < today) return 'expired';
  return expiry <= addDays(today, 60) ? 'soon' : 'valid';
}

export function guestName(g: { title?: string; firstName: string; lastName: string }, withTitle = false, titleText = ''): string {
  return `${withTitle && titleText ? `${titleText} ` : ''}${g.firstName} ${g.lastName}`.trim();
}
