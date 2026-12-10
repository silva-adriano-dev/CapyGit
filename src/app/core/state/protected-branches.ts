import { inject, Injectable } from '@angular/core';
import { CAPYGIT_API } from '../api/capygit-api';
import { RepositoryStore } from './repository.store';

/**
 * Quais branches de destino pedem confirmação antes do push. A lista e o "Não perguntar
 * novamente" ficam em `.git/capygit.json` de cada repositório.
 */
@Injectable({ providedIn: 'root' })
export class ProtectedBranches {
  private readonly api = inject(CAPYGIT_API);
  private readonly store = inject(RepositoryStore);

  /** Se o push para `target` (nome da branch no remoto) deve pedir confirmação. */
  async needsConfirmation(target: string): Promise<boolean> {
    const repo = this.store.repo();
    if (!repo) return false;
    const settings = await this.api.invoke('repo:settings', { repoId: repo.id });
    const name = target.toLowerCase();
    const has = (list: readonly string[]) => list.some((item) => item.toLowerCase() === name);
    return has(settings.confirmPushTo) && !has(settings.dontAskPushTo);
  }

  async dontAskAgain(target: string): Promise<void> {
    const repo = this.store.repo();
    if (repo) await this.api.invoke('repo:settingsDontAskPush', { repoId: repo.id, target });
  }
}
