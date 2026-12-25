import type { SessionInfo } from '@resort/shared';

/** Where to land after signing in: straight into the only property, otherwise the property picker. */
export function landingPath(info: SessionInfo): string {
  const open = info.properties.filter((p) => p.status === 'active');
  const only = open.length === 1 ? open[0] : undefined;
  return only ? `/p/${only.slug}/dashboard` : '/properties';
}

/** Only same-site relative paths are honored for `?next=`. */
export function safeNext(next: string | null | undefined): string | null {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login') ? next : null;
}
