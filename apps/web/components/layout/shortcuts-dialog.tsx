'use client';

import { useTranslations } from 'next-intl';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { navItems } from '@/lib/shell/nav';
import { Kbd } from './kbd';
import { useShell } from './shell-provider';

function Row({ label, keys }: { label: string; keys: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-4 py-2">
      <span className="text-small text-ink">{label}</span>
      <span className="flex items-center gap-1.5">{keys}</span>
    </li>
  );
}

/** The "?" cheat sheet. */
export function ShortcutsDialog() {
  const t = useTranslations('shortcuts');
  const tn = useTranslations('nav.items');
  const { shortcutsOpen, setShortcutsOpen, modKey } = useShell();
  return (
    <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
      <DialogContent className="max-w-xl">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('description')}</DialogDescription>
        <div className="mt-5 grid gap-6 sm:grid-cols-2">
          <section>
            <h3 className="mb-1 text-caption text-faint">{t('groups.general')}</h3>
            <ul className="divide-y divide-default">
              <Row label={t('items.palette')} keys={<Kbd>{modKey} K</Kbd>} />
              <Row label={t('items.search')} keys={<Kbd>/</Kbd>} />
              <Row label={t('items.newBooking')} keys={<Kbd>N</Kbd>} />
              <Row label={t('items.toggleRail')} keys={<Kbd>[</Kbd>} />
              <Row label={t('items.help')} keys={<Kbd>?</Kbd>} />
            </ul>
          </section>
          <section>
            <h3 className="mb-1 text-caption text-faint">{t('groups.navigation')}</h3>
            <ul className="divide-y divide-default">
              {navItems.map((i) => (
                <Row
                  key={i.slug}
                  label={tn(i.slug)}
                  keys={
                    <>
                      <Kbd>G</Kbd>
                      <span className="text-caption text-faint">{t('then')}</span>
                      <Kbd>{i.chord.toUpperCase()}</Kbd>
                    </>
                  }
                />
              ))}
            </ul>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
