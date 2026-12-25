import { DEFAULT_PROPERTY_ID } from './properties';

export function propertyPath(propertyId: string, slug: string): string {
  return `/p/${propertyId}/${slug}`;
}

export const PROPERTIES_PATH = '/properties';
export const ORG_PATH = '/org';

export function newBookingPath(propertyId: string): string {
  return `${propertyPath(propertyId, 'bookings')}?new=1`;
}

export type ParsedPath =
  | { kind: 'property'; propertyId: string; slug: string | undefined }
  | { kind: 'properties' }
  | { kind: 'org' }
  | { kind: 'other' };

export function parsePath(pathname: string): ParsedPath {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'p' && parts[1]) return { kind: 'property', propertyId: parts[1], slug: parts[2] };
  if (parts[0] === 'properties') return { kind: 'properties' };
  if (parts[0] === 'org') return { kind: 'org' };
  return { kind: 'other' };
}

/** Switching property keeps you on the same page type (BUILD_SPEC 7.2). */
export function switchPropertyPath(pathname: string, newPropertyId: string): string {
  const parsed = parsePath(pathname);
  const slug = parsed.kind === 'property' && parsed.slug ? parsed.slug : 'dashboard';
  return propertyPath(newPropertyId, slug);
}

/** Property for links when the URL has none (organization and picker pages). */
export function currentPropertyId(pathname: string): string {
  const parsed = parsePath(pathname);
  return parsed.kind === 'property' ? parsed.propertyId : DEFAULT_PROPERTY_ID;
}
