import { inject, Injectable } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import type { AppInfo } from '../../../../shared/types';
import { notesFor } from './release-notes';
import type { WhatsNewDialogData } from './whats-new-dialog';
import { preferences } from '../../core/preferences/preferences';

const SEEN_VERSION_KEY = 'capygit.versaoVista';

/**
 * Mostra a janela de novidades uma vez por versão: na primeira instalação e depois de cada
 * atualização. Fora do Electron (interface no navegador) não há versão instalada para comparar.
 */
@Injectable({ providedIn: 'root' })
export class WhatsNewService {
  private readonly dialog = inject(Dialog);

  async showIfNew(info: AppInfo | null): Promise<void> {
    if (!info || info.platform === 'browser') return;
    if (preferences.get(SEEN_VERSION_KEY) === info.version) return;
    // Marca já ao abrir: fechar com Esc ou clicando fora também conta como visto.
    preferences.set(SEEN_VERSION_KEY, info.version);
    await this.open(info.version);
  }

  async open(version: string): Promise<void> {
    const { WhatsNewDialog } = await import('./whats-new-dialog');
    this.dialog.open<void, WhatsNewDialogData>(WhatsNewDialog, {
      data: { version, notes: notesFor(version) },
      panelClass: 'dialog-panel',
    });
  }
}
