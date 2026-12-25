'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { navItems } from '@/lib/shell/nav';
import { newBookingPath, propertyPath } from '@/lib/shell/paths';
import { useShellProperties } from '@/lib/shell/use-shell-properties';
import { CHORD_TIMEOUT_MS, isTypingTarget } from '@/lib/shell/shortcuts';
import { useShell } from './shell-provider';

/** Global keyboard shortcuts: Ctrl/⌘ K, /, N, ?, [ and `G then …` navigation chords. */
export function useShortcuts(): void {
  const router = useRouter();
  const pathname = usePathname();
  const { paletteOpen, setPaletteOpen, shortcutsOpen, setShortcutsOpen, toggleRail } = useShell();
  const chord = useRef<ReturnType<typeof setTimeout> | null>(null);

  const propertyId = useShellProperties().fallbackSlug ?? '';

  useEffect(() => {
    const clearChord = () => {
      if (chord.current) clearTimeout(chord.current);
      chord.current = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(!paletteOpen);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target) || paletteOpen) return;
      if (document.querySelector('[role="dialog"][data-state="open"]') && !shortcutsOpen) return;

      if (chord.current) {
        clearChord();
        const target = navItems.find((i) => i.chord === e.key.toLowerCase());
        if (target) {
          e.preventDefault();
          router.push(propertyPath(propertyId, target.slug));
        }
        return;
      }

      switch (e.key) {
        case 'g':
          chord.current = setTimeout(clearChord, CHORD_TIMEOUT_MS);
          break;
        case '/':
          e.preventDefault();
          setPaletteOpen(true);
          break;
        case 'n':
          e.preventDefault();
          router.push(newBookingPath(propertyId));
          break;
        case '?':
          e.preventDefault();
          setShortcutsOpen(!shortcutsOpen);
          break;
        case '[':
          toggleRail();
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      clearChord();
    };
  }, [pathname, propertyId, router, paletteOpen, shortcutsOpen, setPaletteOpen, setShortcutsOpen, toggleRail]);
}
