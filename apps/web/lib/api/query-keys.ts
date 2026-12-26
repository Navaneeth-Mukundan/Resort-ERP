import type { ListParams } from './list-params';

/** Every TanStack Query key in one place, so invalidation never depends on a typo. */
export const queryKeys = {
  health: ['health'] as const,
  auditLogs: {
    all: ['audit-logs'] as const,
    list: (params: ListParams) => ['audit-logs', 'list', params] as const,
  },
  invites: {
    all: ['invites'] as const,
    list: (params: ListParams) => ['invites', 'list', params] as const,
  },
  properties: {
    all: ['properties'] as const,
    list: ['properties', 'list'] as const,
    one: (id: string) => ['properties', 'one', id] as const,
    stats: ['properties', 'stats'] as const,
    overview: (from?: string, to?: string) => ['properties', 'overview', from ?? '', to ?? ''] as const,
    unitTypes: (id: string) => ['properties', id, 'unit-types'] as const,
    units: (id: string) => ['properties', id, 'units'] as const,
    unitsList: (id: string, params: ListParams) => ['properties', id, 'units', 'list', params] as const,
    unit: (id: string, unitId: string) => ['properties', id, 'units', 'one', unitId] as const,
    unitBlocks: (id: string, unitId: string) => ['properties', id, 'units', 'blocks', unitId] as const,
    ratePlans: (id: string) => ['properties', id, 'rate-plans'] as const,
    calendar: (id: string, from: string, days: number) => ['properties', id, 'calendar', from, days] as const,
  },
  guests: {
    all: ['guests'] as const,
    list: (params: ListParams) => ['guests', 'list', params] as const,
    one: (id: string) => ['guests', 'one', id] as const,
    tags: ['guests', 'tags'] as const,
    duplicateGroups: ['guests', 'duplicates'] as const,
    duplicatesOf: (id: string) => ['guests', 'duplicates-of', id] as const,
  },
  bookings: {
    all: ['bookings'] as const,
    list: (propertyId: string, params: unknown) => ['bookings', propertyId, 'list', params] as const,
    views: (propertyId: string) => ['bookings', propertyId, 'views'] as const,
    one: (propertyId: string, id: string) => ['bookings', propertyId, 'one', id] as const,
    activity: (propertyId: string, id: string) => ['bookings', propertyId, 'activity', id] as const,
    availability: (propertyId: string, q: unknown) => ['bookings', propertyId, 'availability', q] as const,
    quote: (propertyId: string, input: unknown) => ['bookings', propertyId, 'quote', input] as const,
    taxes: (propertyId: string) => ['bookings', propertyId, 'taxes'] as const,
    frontDesk: (propertyId: string) => ['bookings', propertyId, 'front-desk'] as const,
    calendar: (propertyId: string, from: string, days: number) => ['bookings', propertyId, 'calendar', from, days] as const,
    // Worked out from the bookings, so every booking change refreshes them.
    businessDay: (propertyId: string) => ['bookings', propertyId, 'business-day'] as const,
    dashboard: (propertyId: string) => ['bookings', propertyId, 'dashboard'] as const,
    nightAudit: (propertyId: string) => ['bookings', propertyId, 'night-audit'] as const,
    nightAudits: (propertyId: string, page: number) => ['bookings', propertyId, 'night-audits', page] as const,
  },
  billing: {
    all: ['billing'] as const,
    list: (propertyId: string, what: string, params: unknown) => ['billing', propertyId, what, params] as const,
    folio: (propertyId: string, id: string) => ['billing', propertyId, 'folio', id] as const,
    invoice: (propertyId: string, id: string) => ['billing', propertyId, 'invoice', id] as const,
    outstanding: (propertyId: string) => ['billing', propertyId, 'outstanding'] as const,
    cash: (propertyId: string, date: string) => ['billing', propertyId, 'cash', date] as const,
  },
  expenses: {
    all: ['expenses'] as const,
    list: (propertyId: string, what: string, params: unknown) => ['expenses', propertyId, what, params] as const,
  },
  employees: {
    all: ['employees'] as const,
    list: (what: string, params: unknown) => ['employees', what, params] as const,
  },
  reports: {
    all: ['reports'] as const,
    one: (id: string, query: unknown) => ['reports', id, query] as const,
    template: ['reports', 'template'] as const,
  },
  team: {
    all: ['team'] as const,
    roles: ['team', 'roles'] as const,
    members: (propertyId: string) => ['team', 'members', propertyId] as const,
  },
  notifications: {
    list: ['notifications', 'list'] as const,
    preferences: ['notifications', 'preferences'] as const,
  },
  integrations: {
    all: (propertyId: string) => ['integrations', propertyId] as const,
    list: (propertyId: string, what: string, page = 1) => ['integrations', propertyId, what, page] as const,
  },
  organization: ['organization'] as const,
  files: {
    all: ['files'] as const,
    list: (params: ListParams) => ['files', 'list', params] as const,
    url: (id: string) => ['files', 'url', id] as const,
  },
};
