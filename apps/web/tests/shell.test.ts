import { describe, expect, it } from 'vitest';
import en from '@/lib/i18n/messages/en.json';
import ar from '@/lib/i18n/messages/ar.json';
import { deepMerge } from '@/lib/i18n/deep-merge';
import { filterCommands, groupCommands } from '@/lib/shell/commands';
import type { Command } from '@/lib/shell/commands';
import { NAV_SLUGS, navItems } from '@/lib/shell/nav';
import { currentPropertySlug, parsePath, switchPropertyPath } from '@/lib/shell/paths';

describe('paths', () => {
  it('keeps the page type when switching property', () => {
    expect(switchPropertyPath('/p/saadiyat/calendar', 'yas')).toBe('/p/yas/calendar');
    expect(switchPropertyPath('/p/saadiyat/bookings/123', 'liwa')).toBe('/p/liwa/bookings');
  });
  it('falls back to the dashboard outside a property', () => {
    expect(switchPropertyPath('/properties', 'yas')).toBe('/p/yas/dashboard');
    expect(switchPropertyPath('/org', 'yas')).toBe('/p/yas/dashboard');
  });
  it('parses paths', () => {
    expect(parsePath('/p/yas/guests')).toEqual({ kind: 'property', propertyId: 'yas', slug: 'guests' });
    expect(parsePath('/properties')).toEqual({ kind: 'properties' });
    expect(parsePath('/org')).toEqual({ kind: 'org' });
    expect(currentPropertySlug('/org', undefined)).toBeUndefined();
    expect(currentPropertySlug('/org', 'yas')).toBe('yas');
    expect(currentPropertySlug('/p/liwa/units', 'yas')).toBe('liwa');
  });
});

describe('command palette filtering', () => {
  const run = () => undefined;
  const commands: Command[] = [
    { id: 'a', group: 'pages', label: 'Front desk', keywords: 'front-desk check in', run },
    { id: 'b', group: 'actions', label: 'New booking', keywords: 'reservation', run },
    { id: 'c', group: 'pages', label: 'Billing', run },
  ];
  it('returns everything for an empty query', () => {
    expect(filterCommands(commands, '  ')).toHaveLength(3);
  });
  it('matches label and keywords, all terms required', () => {
    expect(filterCommands(commands, 'front').map((c) => c.id)).toEqual(['a']);
    expect(filterCommands(commands, 'check in').map((c) => c.id)).toEqual(['a']);
    expect(filterCommands(commands, 'reserv')).toHaveLength(1);
    expect(filterCommands(commands, 'new desk')).toHaveLength(0);
  });
  it('groups in a fixed order', () => {
    expect(groupCommands(commands).map((g) => g.group)).toEqual(['actions', 'pages']);
  });
});

describe('navigation config', () => {
  it('has unique chords and a route per slug', () => {
    const chords = navItems.map((i) => i.chord);
    expect(new Set(chords).size).toBe(chords.length);
    expect(navItems.map((i) => i.slug).sort()).toEqual([...NAV_SLUGS].sort());
  });
});

describe('messages', () => {
  const walk = (tree: Record<string, unknown>, prefix = ''): string[] =>
    Object.entries(tree).flatMap(([k, v]) =>
      typeof v === 'object' && v !== null ? walk(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`],
    );
  it('has a nav label for every slug', () => {
    for (const slug of NAV_SLUGS) expect(en.nav.items[slug], slug).toBeTruthy();
  });
  it('has no empty English strings', () => {
    const empties = walk(en).filter((k) => k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown>)[p], en) === '');
    expect(empties).toEqual([]);
  });
  it('Arabic only contains keys that exist in English, and merges over it', () => {
    const enKeys = new Set(walk(en));
    for (const k of walk(ar)) expect(enKeys.has(k), k).toBe(true);
    const merged = deepMerge(en, ar);
    expect(walk(merged).sort()).toEqual([...enKeys].sort());
  });
});

describe('shell properties from the session', () => {
  const list = [
    { id: '1', slug: 'saadiyat', name: 'Saadiyat', location: '', status: 'active' as const },
    { id: '2', slug: 'draft-one', name: 'Draft', location: '', status: 'draft' as const },
  ];
  it('offers only open properties and finds them by slug', async () => {
    const { findPropertyBySlug, openProperties } = await import('@/lib/shell/properties');
    expect(openProperties(list).map((p) => p.slug)).toEqual(['saadiyat']);
    expect(findPropertyBySlug(list, 'draft-one')?.status).toBe('draft');
    expect(findPropertyBySlug(list, 'nope')).toBeUndefined();
  });
  it('sends every property link to the picker when there is no property', async () => {
    const { propertyPath, newBookingPath } = await import('@/lib/shell/paths');
    expect(propertyPath('', 'calendar')).toBe('/properties');
    expect(newBookingPath('')).toBe('/properties');
    expect(propertyPath('saadiyat', 'calendar')).toBe('/p/saadiyat/calendar');
  });
});
