import type { SessionInfo } from '@resort/shared';

/** What the shell needs to know about a property, straight from the signed-in session. */
export type ShellProperty = SessionInfo['properties'][number];

/** Properties people can work in. Drafts are finished from the properties page, not switched to. */
export const openProperties = (list: readonly ShellProperty[]): ShellProperty[] => list.filter((p) => p.status === 'active');

/** URLs carry the slug (`/p/saadiyat/...`); the API takes the id. */
export const findPropertyBySlug = (list: readonly ShellProperty[], slug: string | undefined): ShellProperty | undefined =>
  list.find((p) => p.slug === slug);
