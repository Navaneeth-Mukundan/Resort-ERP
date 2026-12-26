import { describe, expect, it } from 'vitest';
import en from '@/lib/i18n/messages/en.json';
import { API_SCOPES, IMPORT_COLUMNS, IMPORT_FIELDS, NOTIFICATION_KINDS, OWNER_ONLY, PERMISSIONS, REPORT_TEXT, WEBHOOK_EVENTS } from '@resort/shared';
import ar from '@/lib/i18n/messages/ar.json';

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === 'string' ? [[`${prefix}${k}`, v] as [string, string]] : leaves(v, `${prefix}${k}.`),
  );
}

const english = leaves(en as Tree);

describe('messages', () => {
  it('has no empty English strings', () => {
    expect(english.filter(([, v]) => v.trim() === '').map(([k]) => k)).toEqual([]);
  });

  it('only translates keys that exist in English', () => {
    const known = new Set(english.map(([k]) => k));
    expect(leaves(ar as Tree).filter(([k]) => !known.has(k)).map(([k]) => k)).toEqual([]);
  });

  it('keeps sentences whole: no message ends with a dangling separator', () => {
    expect(english.filter(([, v]) => /[·:→–-]\s*$/.test(v)).map(([k]) => k)).toEqual([]);
  });

  it('uses the same placeholders in every translation', () => {
    const names = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort().join(',');
    const en2 = new Map(english);
    for (const [k, v] of leaves(ar as Tree)) expect(names(v), k).toBe(names(en2.get(k)!));
  });

  it('has the same report words on the page as in the Excel and PDF files', () => {
    const { labels, ...words } = REPORT_TEXT;
    expect({ ...en.reports.text, labels }).toEqual({ ...words, labels });
  });

  it('names every permission, import column, notification, scope and event the settings list', () => {
    const known = new Set(english.map(([k]) => k));
    const wanted = [
      ...PERMISSIONS.filter((p) => !OWNER_ONLY.includes(p)).map((p) => `settings.team.permissions.${p}`),
      ...Object.entries(IMPORT_COLUMNS).flatMap(([kind, columns]) => columns.map((c) => `dataImport.columns.${kind}.${c.key}`)),
      ...IMPORT_FIELDS.map((f) => `dataImport.columns.units.${f}`),
      ...NOTIFICATION_KINDS.map((k) => `settings.notifications.kinds.${k}.name`),
      ...API_SCOPES.map((x) => `settings.integrations.keys.scopes.${x}.name`),
      ...WEBHOOK_EVENTS.map((x) => `settings.integrations.webhooks.events.${x}.name`),
    ];
    expect(wanted.filter((k) => !known.has(k))).toEqual([]);
  });
});
