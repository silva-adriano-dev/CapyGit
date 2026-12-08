import { computed, inject, Injectable, signal } from '@angular/core';
import type {
  CheckoutKind,
  CommitMessage,
  FileChange,
  IpcChannel,
  InvokeArgs,
  IpcResponse,
  OpenRepoResult,
  ResetMode,
} from '../../../../shared/types';
import { BottomPanelStore } from '../../layout/bottom-panel/bottom-panel.store';
import { DialogService } from '../../shared/dialog/dialog.service';
import { CAPYGIT_API, errorMessage } from '../api/capygit-api';
import { NotificationsStore } from '../notifications/notifications.store';
import { RepositoryStore } from './repository.store';

const RESET_DESCRIPTION: Readonly<Record<ResetMode, string>> = {
  soft: 'mantém as alterações preparadas (staged)',
  mixed: 'mantém as alterações no working tree, sem preparar',
  hard: 'DESCARTA todas as alterações não commitadas',
};

/** Operações que alteram o repositório, com confirmação nas destrutivas e avisos de resultado. */
@Injectable({ providedIn: 'root' })
export class GitActions {
  private readonly api = inject(CAPYGIT_API);
  private readonly store = inject(RepositoryStore);
  private readonly dialogs = inject(DialogService);
  private readonly notifications = inject(NotificationsStore);
  private readonly bottomPanel = inject(BottomPanelStore);

  readonly busy = signal<string | null>(null);
  readonly isBusy = computed(() => this.busy() !== null);

  // Repositórios

  async openRepository(): Promise<void> {
    await this.handleOpen(await this.call('repo:open'));
  }

  async openRecent(path: string): Promise<void> {
    try {
      await this.handleOpen(await this.api.invoke('repo:openPath', { path }));
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
      const forget = await this.dialogs.confirm({
        title: 'Não foi possível abrir',
        message: `${path} não pôde ser aberto. Remover da lista de recentes?`,
        confirmLabel: 'Remover',
      });
      if (forget) await this.forgetRecent(path);
    }
  }

  async forgetRecent(path: string): Promise<void> {
    this.store.recent.set(await this.api.invoke('repo:forgetRecent', { path }));
  }

  async initRepository(path?: string): Promise<void> {
    await this.handleOpen(
      await this.run('Criando repositório', () => this.api.invoke('repo:init', { path })),
    );
  }

  async cloneRepository(): Promise<void> {
    const url = await this.dialogs.prompt({
      title: 'Clonar repositório',
      label: 'URL do repositório',
      placeholder: 'https://github.com/dono/projeto.git',
      hint: 'Em seguida você escolhe a pasta onde o clone será criado.',
      confirmLabel: 'Escolher pasta e clonar',
    });
    if (!url) return;
    await this.handleOpen(await this.run('Clonando', () => this.api.invoke('repo:clone', { url })));
  }

  async revealRepository(): Promise<void> {
    const repo = this.store.repo();
    if (repo) await this.call('repo:reveal', { repoId: repo.id });
  }

  private async handleOpen(result: OpenRepoResult | undefined): Promise<void> {
    if (!result || result.kind === 'cancelled') return;
    if (result.kind === 'opened') {
      await this.store.show(result.repo);
      return;
    }
    const init = await this.dialogs.confirm({
      title: 'Esta pasta não é um repositório Git',
      message: `${result.path} ainda não é um repositório. Deseja iniciar um repositório Git nela?`,
      confirmLabel: 'Iniciar repositório',
    });
    if (init) await this.initRepository(result.path);
  }

  // Working tree

  saveFile(path: string, content: string): Promise<boolean> {
    return this.write('Salvando', 'repo:writeFile', { path, content }, `${path} salvo`);
  }

  stage(files: readonly FileChange[]): Promise<boolean> {
    return this.write('Preparando', 'git:stage', { paths: files.map((file) => file.path) });
  }

  unstage(files: readonly FileChange[]): Promise<boolean> {
    return this.write('Removendo do stage', 'git:unstage', {
      paths: files.map((file) => file.path),
    });
  }

  async discard(files: readonly FileChange[]): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: files.length === 1 ? 'Descartar alterações?' : `Descartar ${files.length} arquivos?`,
      message:
        files.length === 1
          ? `As alterações em ${files[0].path} serão perdidas. Isso não pode ser desfeito.`
          : 'As alterações não preparadas desses arquivos serão perdidas. Isso não pode ser desfeito.',
      confirmLabel: 'Descartar',
      danger: true,
    });
    if (!confirmed) return;
    await this.write('Descartando', 'git:discard', {
      tracked: files.filter((file) => file.status !== 'untracked').map((file) => file.path),
      untracked: files.filter((file) => file.status === 'untracked').map((file) => file.path),
    });
  }

  async commit(message: CommitMessage, amend: boolean): Promise<boolean> {
    return this.write(
      amend ? 'Corrigindo commit' : 'Commitando',
      'git:commit',
      { ...message, amend },
      amend ? 'Commit corrigido' : 'Commit criado',
    );
  }

  async lastCommitMessage(): Promise<CommitMessage | undefined> {
    const repo = this.store.repo();
    return repo ? this.call('git:lastCommitMessage', { repoId: repo.id }) : undefined;
  }

  // Branches, tags e commits

  checkout(ref: string, kind: CheckoutKind): Promise<boolean> {
    return this.write(
      'Fazendo checkout',
      'git:checkout',
      { ref, kind },
      `Checkout de ${shortRef(ref)}`,
    );
  }

  async checkoutCommit(sha: string): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: 'Checkout de commit',
      message: `O repositório ficará em "detached HEAD" no commit ${sha.slice(0, 7)}. Commits feitos assim não pertencem a nenhuma branch.`,
      confirmLabel: 'Fazer checkout',
    });
    if (confirmed) await this.checkout(sha, 'commit');
  }

  async createBranch(startPoint?: string): Promise<void> {
    const name = await this.dialogs.prompt({
      title: startPoint ? `Nova branch a partir de ${startPoint.slice(0, 7)}` : 'Nova branch',
      label: 'Nome da branch',
      placeholder: 'feature/minha-funcionalidade',
      hint: 'Depois de criada, a branch vira a atual.',
      confirmLabel: 'Criar branch',
    });
    if (name)
      await this.write(
        'Criando branch',
        'git:branchCreate',
        { name, startPoint, checkout: true },
        `Branch ${name} criada`,
      );
  }

  async deleteBranch(name: string): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: `Excluir a branch ${name}?`,
      message:
        'Commits que só existem nela ficam inacessíveis. Branches não mescladas exigem confirmação extra.',
      confirmLabel: 'Excluir',
      danger: true,
    });
    if (!confirmed) return;
    const deleted = await this.write(
      'Excluindo branch',
      'git:branchDelete',
      { name, force: false },
      `Branch ${name} excluída`,
      false,
    );
    if (deleted) return;
    const force = await this.dialogs.confirm({
      title: 'A branch não está mesclada',
      message: `${name} tem commits que não estão em outra branch. Excluir mesmo assim?`,
      confirmLabel: 'Excluir à força',
      danger: true,
    });
    if (force)
      await this.write(
        'Excluindo branch',
        'git:branchDelete',
        { name, force: true },
        `Branch ${name} excluída`,
      );
  }

  async createTag(sha: string): Promise<void> {
    const name = await this.dialogs.prompt({
      title: `Nova tag em ${sha.slice(0, 7)}`,
      label: 'Nome da tag',
      placeholder: 'v1.0.0',
      confirmLabel: 'Criar tag',
    });
    if (name) await this.write('Criando tag', 'git:tagCreate', { name, sha }, `Tag ${name} criada`);
  }

  async deleteTag(name: string): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: `Excluir a tag ${name}?`,
      message: 'A tag será removida só do repositório local.',
      confirmLabel: 'Excluir',
      danger: true,
    });
    if (confirmed)
      await this.write('Excluindo tag', 'git:tagDelete', { name }, `Tag ${name} excluída`);
  }

  cherryPick(sha: string): Promise<boolean> {
    return this.write(
      'Cherry-pick',
      'git:cherryPick',
      { sha },
      `Cherry-pick de ${sha.slice(0, 7)} aplicado`,
    );
  }

  async revert(sha: string): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: `Reverter ${sha.slice(0, 7)}?`,
      message: 'Será criado um novo commit desfazendo as alterações deste commit.',
      confirmLabel: 'Reverter',
    });
    if (confirmed) await this.write('Revertendo', 'git:revert', { sha }, 'Commit revertido');
  }

  /** `targetLabel` aparece no lugar do hash quando o destino é uma branch. */
  async reset(sha: string, mode: ResetMode, targetLabel?: string): Promise<void> {
    const branch = this.store.repo()?.currentBranch ?? 'HEAD';
    const confirmed = await this.dialogs.confirm({
      title: `Reset ${mode} de ${branch} para ${targetLabel ?? sha.slice(0, 7)}?`,
      message: `O reset ${mode} ${RESET_DESCRIPTION[mode]}.`,
      confirmLabel: `Reset ${mode}`,
      danger: mode === 'hard',
    });
    if (confirmed) await this.write('Reset', 'git:reset', { sha, mode }, `Reset ${mode} concluído`);
  }

  // Merge, rebase e operações em andamento

  /** Merge de `source` na branch atual. */
  async merge(source: string): Promise<void> {
    const current = this.store.repo()?.currentBranch;
    if (!current) {
      this.notifications.show('error', 'Faça checkout de uma branch antes do merge.');
      return;
    }
    await this.writeOrConflict(
      'Merge',
      'git:merge',
      { ref: source },
      `${source} mesclada em ${current}`,
    );
  }

  /** Merge de `source` em `target`; se `target` não for a atual, faz checkout dela antes. */
  async mergeInto(source: string, target: string): Promise<void> {
    if (target !== this.store.repo()?.currentBranch) {
      const confirmed = await this.dialogs.confirm({
        title: `Merge de ${source} em ${target}?`,
        message: `Vai fazer checkout de ${target} e depois o merge de ${source} nela.`,
        confirmLabel: 'Checkout e merge',
      });
      if (!confirmed || !(await this.checkout(target, 'local'))) return;
    }
    await this.merge(source);
  }

  /** Rebase de `branch` sobre `onto`; se `branch` não for a atual, o Git faz checkout dela. */
  async rebase(branch: string, onto: string): Promise<void> {
    const isCurrent = branch === this.store.repo()?.currentBranch;
    const confirmed = await this.dialogs.confirm({
      title: `Rebase de ${branch} sobre ${onto}?`,
      message:
        `Os commits de ${branch} que não estão em ${onto} serão reaplicados por cima de ${onto}, ` +
        `com hashes novos.` +
        (isCurrent ? '' : ` O checkout de ${branch} é feito antes.`) +
        ` Se ${branch} já foi enviada, o próximo push precisará de força.`,
      confirmLabel: 'Fazer rebase',
    });
    if (!confirmed) return;
    await this.writeOrConflict(
      'Rebase',
      'git:rebase',
      isCurrent ? { onto } : { onto, branch },
      `${branch} agora está sobre ${onto}`,
    );
  }

  /** Aponta uma branch que não está em uso para outra (reset sem checkout). */
  async moveBranch(name: string, target: string): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: `Reset de ${name} para ${target}?`,
      message: `${name} passará a apontar para o mesmo commit de ${target}. Commits que só existiam em ${name} deixam de ter branch.`,
      confirmLabel: 'Fazer reset',
      danger: true,
    });
    if (!confirmed) return;
    await this.write(
      'Reset de branch',
      'git:branchMove',
      { name, target },
      `${name} agora aponta para ${target}`,
    );
  }

  /** Conclui o merge/rebase/cherry-pick/revert em andamento depois de resolver os conflitos. */
  continueOperation(): Promise<void> {
    return this.writeOrConflict('Continuando', 'git:operationContinue', {}, 'Operação concluída');
  }

  async abortOperation(): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: 'Abortar a operação em andamento?',
      message:
        'O repositório volta ao estado de antes do merge/rebase. Resoluções de conflito feitas até aqui são perdidas.',
      confirmLabel: 'Abortar',
      danger: true,
    });
    if (confirmed) await this.write('Abortando', 'git:operationAbort', {}, 'Operação abortada');
  }

  // Stash

  async stash(): Promise<void> {
    const message = await this.dialogs.prompt({
      title: 'Guardar alterações (stash)',
      label: 'Mensagem (opcional)',
      placeholder: 'trabalho em andamento',
      hint: 'Arquivos novos (não rastreados) também são guardados.',
      confirmLabel: 'Guardar',
      optional: true,
    });
    if (message !== undefined) {
      await this.write(
        'Guardando',
        'git:stashPush',
        { message: message || undefined, includeUntracked: true },
        'Alterações guardadas no stash',
      );
    }
  }

  stashPop(index = 0): Promise<boolean> {
    return this.write('Aplicando stash', 'git:stashPop', { index }, 'Stash aplicado e removido');
  }

  stashApply(index: number): Promise<boolean> {
    return this.write('Aplicando stash', 'git:stashApply', { index }, 'Stash aplicado');
  }

  async stashDrop(index: number): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: `Descartar stash@{${index}}?`,
      message: 'As alterações guardadas nele serão perdidas.',
      confirmLabel: 'Descartar',
      danger: true,
    });
    if (confirmed)
      await this.write('Descartando stash', 'git:stashDrop', { index }, 'Stash descartado');
  }

  // Remotos

  fetch(): Promise<boolean> {
    return this.write('Fetch', 'git:fetch', {}, 'Fetch concluído');
  }

  pull(): Promise<boolean> {
    return this.write('Pull', 'git:pull', {}, 'Pull concluído');
  }

  push(): Promise<boolean> {
    return this.write('Push', 'git:push', {}, 'Push concluído');
  }

  async copy(text: string, label: string): Promise<void> {
    await navigator.clipboard.writeText(text);
    this.notifications.show('info', `${label} copiado`);
  }

  // Infraestrutura

  /** Chama um canal do repositório aberto; mostra o erro e devolve `false` se falhar. */
  private async write<C extends IpcChannel>(
    label: string,
    channel: C,
    request: Omit<InvokeArgs<C>[0] & object, 'repoId'>,
    success?: string,
    showError = true,
  ): Promise<boolean> {
    const repo = this.store.repo();
    if (!repo) return false;
    const args = [{ ...request, repoId: repo.id }] as unknown as InvokeArgs<C>;
    const result = await this.run(label, () => this.api.invoke(channel, ...args), showError);
    if (result === undefined) return false;
    if (success) this.notifications.show('success', success);
    await this.store.refresh();
    return true;
  }

  /**
   * Para merge e rebase: se o Git parar por conflitos, isso não é um erro a mostrar,
   * e sim um estado a resolver; abre o painel de conflitos.
   */
  private async writeOrConflict<C extends IpcChannel>(
    label: string,
    channel: C,
    request: Omit<InvokeArgs<C>[0] & object, 'repoId'>,
    success: string,
  ): Promise<void> {
    const repo = this.store.repo();
    if (!repo) return;
    const args = [{ ...request, repoId: repo.id }] as unknown as InvokeArgs<C>;
    let failure: unknown = null;
    this.busy.set(label);
    try {
      await this.api.invoke(channel, ...args);
    } catch (error) {
      failure = error;
    } finally {
      this.busy.set(null);
    }
    await this.store.refresh();
    if (!failure) {
      this.notifications.show('success', success);
    } else if (this.store.repo()?.state !== 'clean') {
      this.notifications.show(
        'info',
        `${label} parou por conflitos: resolva os arquivos e clique em Continuar no painel Conflitos.`,
      );
      this.bottomPanel.show('conflicts');
    } else {
      this.notifications.show('error', errorMessage(failure));
    }
  }

  /** Devolve `undefined` só quando falha; canais sem resposta (void) viram `true`. */
  private async run<T>(
    label: string,
    operation: () => Promise<T>,
    showError = true,
  ): Promise<T | undefined> {
    this.busy.set(label);
    try {
      return (await operation()) ?? (true as T);
    } catch (error) {
      if (showError) this.notifications.show('error', errorMessage(error));
      return undefined;
    } finally {
      this.busy.set(null);
    }
  }

  private async call<C extends IpcChannel>(
    channel: C,
    ...args: InvokeArgs<C>
  ): Promise<IpcResponse<C> | undefined> {
    try {
      return await this.api.invoke(channel, ...args);
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
      return undefined;
    }
  }
}

function shortRef(ref: string): string {
  return /^[0-9a-f]{40}$/.test(ref) ? ref.slice(0, 7) : ref;
}
