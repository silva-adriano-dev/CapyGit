import { inject, Injectable, signal } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import type { UpdateState } from '../../../../shared/types';
import { CAPYGIT_API } from '../api/capygit-api';
import { NotificationsStore } from '../notifications/notifications.store';

/** Espelha as atualizações do processo principal: avisa da versão nova e instala quando pedir. */
@Injectable({ providedIn: 'root' })
export class UpdateStore {
  private readonly api = inject(CAPYGIT_API);
  private readonly notifications = inject(NotificationsStore);
  private readonly dialog = inject(Dialog);
  private readonly state = signal<UpdateState | null>(null);
  /** A busca manual avisa também quando já está na última versão. */
  private manualCheck = false;

  readonly current = this.state.asReadonly();
  /** Versão nova ainda não instalada (continua valendo enquanto baixa). */
  readonly available = signal<{ version: string; changes: readonly string[] } | null>(null);

  async load(): Promise<void> {
    this.api.on('update:state', (state) => this.apply(state));
    try {
      this.apply(await this.api.invoke('update:state'));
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

  /** Baixa, confere e instala a versão nova; o app fecha e abre de novo atualizado. */
  install(): Promise<void> {
    return this.api.invoke('update:install');
  }

  /** Janela com a versão nova, o que vem nela e o botão para baixar e instalar. */
  async showAvailable(): Promise<void> {
    const { UpdateDialog } = await import('./update-dialog');
    this.dialog.open(UpdateDialog, { panelClass: 'dialog-panel' });
  }

  private apply(state: UpdateState): void {
    this.state.set(state);
    if (state.kind === 'available')
      this.available.set({ version: state.version, changes: state.changes });
    else if (state.kind === 'idle') this.available.set(null);
    if (!this.manualCheck) return;
    // Procurou na mão e achou: já mostra o que tem na versão nova.
    if (state.kind === 'available') {
      this.manualCheck = false;
      void this.showAvailable();
      return;
    }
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
