export const PROPERTIES_PATH = '/properties';

/** A page of a property. Without a property (a user with none open yet) every link leads to the picker. */
export function propertyPath(propertyId: string, slug: string): string {
  return propertyId ? `/p/${propertyId}/${slug}` : PROPERTIES_PATH;
}
export const ORG_PATH = '/org';

export function newBookingPath(propertyId: string): string {
  return propertyId ? `${propertyPath(propertyId, 'bookings')}?new=1` : PROPERTIES_PATH;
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

/** The property slug in the URL, or `fallback` on pages that have none (picker, organization). */
export function currentPropertySlug<T extends string | undefined>(pathname: string, fallback: T): string | T {
  const parsed = parsePath(pathname);
  return parsed.kind === 'property' ? parsed.propertyId : fallback;
}

export const NEW_PROPERTY_PATH = '/properties/new';

/** The add-property wizard for a draft (the id is the API id, not the slug). */
export const setupPath = (propertyId: string): string => `/properties/${propertyId}/setup`;
