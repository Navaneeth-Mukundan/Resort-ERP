'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  DENSITY_STORAGE_KEY,
  THEME_STORAGE_KEY,
  type Density,
  type Theme,
} from './tokens';

interface ThemeContextValue {
  theme: Theme;
  density: Density;
  setTheme: (theme: Theme) => void;
  setDensity: (density: Density) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('light');
  const [density, setDensityState] = useState<Density>('comfortable');

  // The inline init script already applied the attributes; sync React state to them.
  useEffect(() => {
    const root = document.documentElement;
    setThemeState(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    setDensityState(root.getAttribute('data-density') === 'compact' ? 'compact' : 'comfortable');
  }, []);

  const setTheme = useCallback((next: Theme) => {
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(THEME_STORAGE_KEY, next);
    setThemeState(next);
  }, []);

  const setDensity = useCallback((next: Density) => {
    document.documentElement.setAttribute('data-density', next);
    localStorage.setItem(DENSITY_STORAGE_KEY, next);
    setDensityState(next);
  }, []);

  const value = useMemo(
    () => ({ theme, density, setTheme, setDensity }),
    [theme, density, setTheme, setDensity],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>');
  return ctx;
}
