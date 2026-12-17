import { DOCUMENT, effect, inject, Injectable, signal } from '@angular/core';
import { preferences } from '../preferences/preferences';

export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'capygit.theme';
const COLOR_SCHEME: Readonly<Record<ThemePreference, string>> = {
  system: 'light dark',
  light: 'light',
  dark: 'dark',
};
const NEXT_PREFERENCE: Readonly<Record<ThemePreference, ThemePreference>> = {
  dark: 'light',
  light: 'system',
  system: 'dark',
};
const DEFAULT_PREFERENCE: ThemePreference = 'dark';

/** O tema inteiro deriva de `color-scheme`: as cores usam `light-dark()`, então trocar é instantâneo. */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly state = signal<ThemePreference>(readStoredPreference());

  readonly preference = this.state.asReadonly();

  constructor() {
    effect(() => {
      const preference = this.state();
      this.document.documentElement.style.colorScheme = COLOR_SCHEME[preference];
      preferences.set(STORAGE_KEY, preference);
    });
  }

  set(preference: ThemePreference): void {
    this.state.set(preference);
  }

  cycle(): void {
    this.state.update((current) => NEXT_PREFERENCE[current]);
  }
}

function readStoredPreference(): ThemePreference {
  const stored = preferences.get(STORAGE_KEY);
  return stored === 'light' || stored === 'dark' || stored === 'system'
    ? stored
    : DEFAULT_PREFERENCE;
}
