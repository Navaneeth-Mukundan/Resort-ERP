import { describe, expect, it } from 'vitest';
import type { SessionInfo } from '@resort/shared';
import { landingPath, safeNext } from './paths';

const info = (slugs: string[], drafts: string[] = []) =>
  ({
    properties: [
      ...slugs.map((slug) => ({ id: slug, slug, name: slug, location: '', status: 'active' })),
      ...drafts.map((slug) => ({ id: slug, slug, name: slug, location: '', status: 'draft' })),
    ],
  }) as SessionInfo;

describe('landingPath', () => {
  it('goes straight into a single property, otherwise to the picker', () => {
    expect(landingPath(info(['saadiyat']))).toBe('/p/saadiyat/dashboard');
    expect(landingPath(info(['saadiyat', 'yas']))).toBe('/properties');
    expect(landingPath(info([]))).toBe('/properties');
    expect(landingPath(info([], ['unfinished']))).toBe('/properties');
  });

  it('ignores unfinished drafts when counting properties', () => {
    expect(landingPath(info(['saadiyat'], ['unfinished']))).toBe('/p/saadiyat/dashboard');
  });
});

describe('safeNext', () => {
  it('only accepts same-site relative paths', () => {
    expect(safeNext('/p/saadiyat/calendar?x=1')).toBe('/p/saadiyat/calendar?x=1');
    for (const bad of [null, '', 'https://evil.test', '//evil.test', '/login', '/login?next=/', 'javascript:alert(1)']) {
      expect(safeNext(bad)).toBeNull();
    }
  });
});
