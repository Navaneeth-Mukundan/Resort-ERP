'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

const RAIL_STORAGE_KEY = 'resort-os.rail';

interface ShellContextValue {
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  shortcutsOpen: boolean;
  setShortcutsOpen: (open: boolean) => void;
  moreOpen: boolean;
  setMoreOpen: (open: boolean) => void;
  railExpanded: boolean;
  toggleRail: () => void;
  /** "⌘" on Apple platforms, "Ctrl" elsewhere (resolved after mount). */
  modKey: string;
}

const ShellContext = createContext<ShellContextValue | null>(null);

export function ShellProvider({ children }: { children: ReactNode }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [railExpanded, setRailExpanded] = useState(false);
  const [modKey, setModKey] = useState('Ctrl');

  useEffect(() => {
    setRailExpanded(localStorage.getItem(RAIL_STORAGE_KEY) === 'expanded');
    setModKey(/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl');
  }, []);

  const toggleRail = useCallback(() => {
    setRailExpanded((prev) => {
      localStorage.setItem(RAIL_STORAGE_KEY, prev ? 'collapsed' : 'expanded');
      return !prev;
    });
  }, []);

  const value = useMemo(
    () => ({
      paletteOpen,
      setPaletteOpen,
      shortcutsOpen,
      setShortcutsOpen,
      moreOpen,
      setMoreOpen,
      railExpanded,
      toggleRail,
      modKey,
    }),
    [paletteOpen, shortcutsOpen, moreOpen, railExpanded, toggleRail, modKey],
  );
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useShell(): ShellContextValue {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error('useShell must be used inside <ShellProvider>');
  return ctx;
}
