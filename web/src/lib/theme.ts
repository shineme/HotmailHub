import { useEffect, useState } from 'react';

export type ThemeMode = 'auto' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'hotmailhub_theme_mode';

export function resolveThemeByMode(mode: ThemeMode, now = new Date()): ResolvedTheme {
  if (mode === 'light' || mode === 'dark') return mode;
  const h = now.getHours();
  return h >= 6 && h < 19 ? 'light' : 'dark';
}

export function applyThemeToDom(resolved: ResolvedTheme) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.classList.toggle('dark', resolved === 'dark');
}

export function getSavedThemeMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'auto' || raw === 'light' || raw === 'dark') return raw;
  } catch {
    // ignore
  }
  return 'auto';
}

export function useTheme() {
  const [mode, setModeState] = useState<ThemeMode>(getSavedThemeMode);
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveThemeByMode(getSavedThemeMode()));

  const setMode = (next: ThemeMode) => {
    setModeState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
    const r = resolveThemeByMode(next);
    setResolved(r);
    applyThemeToDom(r);
  };

  const cycleMode = () => {
    const order: ThemeMode[] = ['auto', 'light', 'dark'];
    const next = order[(order.indexOf(mode) + 1) % order.length];
    setMode(next);
  };

  useEffect(() => {
    const r = resolveThemeByMode(mode);
    setResolved(r);
    applyThemeToDom(r);

    if (mode !== 'auto') return;
    const timer = window.setInterval(() => {
      const next = resolveThemeByMode('auto');
      setResolved(next);
      applyThemeToDom(next);
    }, 60000);
    return () => window.clearInterval(timer);
  }, [mode]);

  return { mode, resolved, setMode, cycleMode };
}
