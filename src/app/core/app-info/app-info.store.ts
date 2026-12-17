import { computed, inject, Injectable, signal } from '@angular/core';
import type { AppInfo } from '../../../../shared/types';
import { CAPYGIT_API } from '../api/capygit-api';
import { flushPreferences } from '../preferences/preferences';

export type GitAvailability = 'checking' | 'ok' | 'outdated' | 'missing' | 'not-applicable';

@Injectable({ providedIn: 'root' })
export class AppInfoStore {
  private readonly api = inject(CAPYGIT_API);
  private readonly state = signal<AppInfo | null>(null);

  readonly info = this.state.asReadonly();
  readonly gitAvailability = computed<GitAvailability>(() => {
    const info = this.state();
    if (!info) return 'checking';
    if (info.platform === 'browser') return 'not-applicable';
    if (!info.git) return 'missing';
    return info.git.supported ? 'ok' : 'outdated';
  });

  async load(): Promise<void> {
    this.state.set(await this.api.invoke('app:info'));
  }

  /** Abre a outra versão do CapyGit (que vira a padrão) e fecha esta. */
  async switchVersion(): Promise<void> {
    // A outra versão abre já com as abas e os painéis como estão agora.
    flushPreferences();
    await this.api.invoke('app:switchVersion');
  }
}
