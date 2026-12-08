import { computed, inject, Injectable, signal } from '@angular/core';
import type { UpdateState } from '../../../../shared/types';
import { CAPYGIT_API } from '../api/capygit-api';
import { NotificationsStore } from '../notifications/notifications.store';

/** Espelha a atualização automática do processo principal. */
@Injectable({ providedIn: 'root' })
export class UpdateStore {
  private readonly api = inject(CAPYGIT_API);
  private readonly notifications = inject(NotificationsStore);
  private readonly state = signal<UpdateState | null>(null);
  /** A busca manual avisa também quando já está na última versão. */
  private manualCheck = false;

  readonly current = this.state.asReadonly();
  readonly ready = computed(() => {
    const state = this.state();
    return state?.kind === 'ready' ? state.version : null;
  });

  async load(): Promise<void> {
    this.api.on('update:state', (state) => this.apply(state));
    try {
      this.state.set(await this.api.invoke('update:state'));
    } catch {
      this.state.set({ kind: 'unsupported', reason: 'Disponível apenas no aplicativo desktop.' });
    }
  }

  async check(): Promise<void> {
    const state = this.state();
    if (state?.kind === 'unsupported') {
      this.notifications.show('info', state.reason);
      return;
    }
    this.manualCheck = true;
    await this.api.invoke('update:check');
  }

  install(): Promise<void> {
    return this.api.invoke('update:install');
  }

  private apply(state: UpdateState): void {
    this.state.set(state);
    if (state.kind === 'ready')
      this.notifications.show(
        'success',
        `CapyGit ${state.version} baixado. Reinicie pela barra de status para atualizar.`,
      );
    if (!this.manualCheck) return;
    if (state.kind === 'idle') {
      this.notifications.show('info', 'O CapyGit já está na versão mais recente.');
      this.manualCheck = false;
    } else if (state.kind === 'error') {
      this.notifications.show('error', state.message);
      this.manualCheck = false;
    } else if (state.kind !== 'checking') {
      this.manualCheck = false;
    }
  }
}
