import { loadStoredSettings, saveStoredSettings, SETTINGS_UPDATED_EVENT } from './api';

export type ThemeMode = 'light' | 'dark' | 'system';

export function getStoredThemeMode(): ThemeMode {
  const raw = loadStoredSettings()?.themeMode;
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return 'light';
}

export function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'system') {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'light';
  }
  return mode;
}

export function applyTheme(mode: ThemeMode): 'light' | 'dark' {
  const resolved = resolveTheme(mode);
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    document.documentElement.style.colorScheme = resolved;
  }
  return resolved;
}

export function setThemeMode(mode: ThemeMode): 'light' | 'dark' {
  const current = loadStoredSettings() || {};
  saveStoredSettings({ ...current, themeMode: mode });
  return applyTheme(mode);
}

export function initTheme(): () => void {
  applyTheme(getStoredThemeMode());

  const onSettingsUpdated = () => {
    applyTheme(getStoredThemeMode());
  };

  const mediaQuery =
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;

  const onSystemThemeChange = () => {
    if (getStoredThemeMode() === 'system') {
      applyTheme('system');
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(SETTINGS_UPDATED_EVENT, onSettingsUpdated);
  }
  mediaQuery?.addEventListener('change', onSystemThemeChange);

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(SETTINGS_UPDATED_EVENT, onSettingsUpdated);
    }
    mediaQuery?.removeEventListener('change', onSystemThemeChange);
  };
}
