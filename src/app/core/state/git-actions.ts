import { computed, inject, Injectable, signal } from '@angular/core';
import type {
  Branch,
  BranchSyncStatus,
  CheckoutKind,
  CommitMessage,
  ConflictSide,
  FileChange,
  IpcChannel,
  InvokeArgs,
  IpcResponse,
  OpenRepoResult,
  ResetMode,
  Stash,
} from '../../../../shared/types';
import { BottomPanelStore } from '../../layout/bottom-panel/bottom-panel.store';
import { DialogService } from '../../shared/dialog/dialog.service';
import { CAPYGIT_API, errorMessage } from '../api/capygit-api';
import { NotificationsStore } from '../notifications/notifications.store';
import { ProtectedBranches } from './protected-branches';
import { RepositoryStore } from './repository.store';

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

const FORCE_PUSH_OPTION = (upstream: string) =>
  ({
    id: 'force',
    label: 'Forçar o push',
    description: `Sobrescreve ${upstream} com a sua versão. Os commits que só estão no remoto são perdidos para todos.`,
    danger: true,
  }) as const;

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
  private readonly protectedBranches = inject(ProtectedBranches);
  private readonly notifications = inject(NotificationsStore);
  private readonly bottomPanel = inject(BottomPanelStore);

  readonly busy = signal<string | null>(null);
  readonly isBusy = computed(() => this.busy() !== null);

  // Repositórios

  async openRepository(): Promise<void> {
    await this.handleOpen(await this.call('repo:open'));
  }

  /** Põe na lista todos os repositórios de uma pasta (ela e as subpastas diretas). */
  async addRepositoryFolder(): Promise<void> {
    const result = await this.call('repo:addFolder');
    if (!result || result.kind === 'cancelled') return;
    this.store.recent.set(result.recent);
    if (result.found === 0) {
      this.notifications.show(
        'info',
        'Nenhum repositório encontrado na pasta nem nas subpastas do primeiro nível.',
      );
      return;
    }
    const already = result.found - result.added;
    this.notifications.show(
      'success',
      `${result.found} ${plural(result.found, 'repositório encontrado', 'repositórios encontrados')}` +
        (already > 0 ? ` (${already} já ${plural(already, 'estava', 'estavam')} na lista).` : '.'),
    );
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

  /** Grava o arquivo resolvido e o marca como resolvido (git add). */
  async resolveConflict(path: string, content: string): Promise<boolean> {
    const saved = await this.write('Salvando resolução', 'repo:writeFile', { path, content });
    return (
      saved &&
      this.write(
        'Marcando como resolvido',
        'git:stage',
        { paths: [path] },
        `Conflito em ${path} resolvido`,
      )
    );
  }

  /** Fica com o arquivo inteiro de um lado; `deletes` avisa que isso apaga o arquivo. */
  async resolveWithSide(
    path: string,
    side: ConflictSide,
    label: string,
    deletes: boolean,
  ): Promise<boolean> {
    if (deletes) {
      const confirmed = await this.dialogs.confirm({
        title: `Apagar ${path}?`,
        message: `Em ${label} o arquivo foi apagado. Ficar com essa versão apaga o arquivo.`,
        confirmLabel: 'Apagar arquivo',
        danger: true,
      });
      if (!confirmed) return false;
    }
    return this.write(
      'Resolvendo',
      'git:resolveSide',
      { path, side },
      `Conflito em ${path} resolvido com ${label}`,
    );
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
    if (!files.length) return;
    const untracked = files.filter((file) => file.status === 'untracked');
    const single = files.length === 1;
    const confirmed = await this.dialogs.confirm({
      title: single
        ? untracked.length
          ? `Excluir ${baseName(files[0].path)}?`
          : `Descartar as alterações em ${baseName(files[0].path)}?`
        : `Descartar as alterações de ${files.length} arquivos?`,
      message:
        (single
          ? untracked.length
            ? 'O arquivo é novo (não rastreado) e será apagado do disco.'
            : 'O arquivo volta a ficar como no último commit.'
          : `Os arquivos voltam a ficar como no último commit${untracked.length ? `, e ${untracked.length} ${plural(untracked.length, 'arquivo novo será apagado', 'arquivos novos serão apagados')} do disco` : ''}.`) +
        ' Isso não pode ser desfeito.',
      details: single ? [files[0].path] : listForDialog(files.map((file) => file.path)),
      confirmLabel: single
        ? untracked.length
          ? 'Excluir'
          : 'Descartar'
        : `Descartar ${files.length} arquivos`,
      danger: true,
    });
    if (!confirmed) return;
    await this.write(
      'Descartando',
      'git:discard',
      {
        tracked: files.filter((file) => file.status !== 'untracked').map((file) => file.path),
        untracked: untracked.map((file) => file.path),
      },
      single ? 'Alterações descartadas' : `Alterações de ${files.length} arquivos descartadas`,
    );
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

  /**
   * Duplo clique numa branch remota. Sem branch local correspondente, cria e faz checkout.
   * Se a local já existe e está diferente, pergunta se reseta a local para a remota.
   */
  async openRemoteBranch(remote: Branch): Promise<void> {
    const short = remote.remote ? remote.name.slice(remote.remote.length + 1) : remote.name;
    const local =
      this.store.localBranches().find((branch) => branch.upstream === remote.name) ??
      this.store.localBranches().find((branch) => branch.name === short);
    if (!local) {
      await this.checkout(remote.name, 'remote');
      return;
    }
    if (local.sha === remote.sha) {
      if (!local.isCurrent) await this.checkout(local.name, 'local');
      else this.notifications.show('info', `${local.name} já está igual a ${remote.name}.`);
      return;
    }
    const pending = local.isCurrent ? this.store.changeCount() : 0;
    const confirmed = await this.dialogs.confirm({
      title: `Resetar ${local.name} para ${remote.name}?`,
      message:
        `${local.name} está diferente de ${remote.name} e vai ficar igual a ela. Commits que só existem na local deixam de ter branch` +
        (pending
          ? ` e ${plural(pending, 'a alteração não commitada é descartada', `as ${pending} alterações não commitadas são descartadas`)}.`
          : '.') +
        (local.isCurrent ? '' : ` Depois faz checkout de ${local.name}.`),
      confirmLabel: 'Resetar para a remota',
      danger: true,
    });
    if (!confirmed) return;
    if (local.isCurrent) {
      await this.write(
        'Reset',
        'git:reset',
        { sha: remote.sha, mode: 'hard' },
        `${local.name} agora é igual a ${remote.name}`,
      );
    } else if (
      await this.write(
        'Reset de branch',
        'git:branchMove',
        { name: local.name, target: remote.name },
        `${local.name} agora é igual a ${remote.name}`,
      )
    ) {
      await this.checkout(local.name, 'local');
    }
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

  async renameBranch(name: string): Promise<void> {
    const branch = this.store.refs()?.branches.find((b) => !b.isRemote && b.name === name);
    const to = await this.dialogs.prompt({
      title: `Renomear a branch ${name}`,
      label: 'Nome novo',
      initialValue: name,
      confirmLabel: 'Renomear',
    });
    if (!to || to === name) return;

    let alsoRemote = false;
    if (branch?.upstream && !branch.upstreamGone) {
      const choice = await this.dialogs.choose({
        title: `Renomear ${name} também no remoto?`,
        message: `A branch está publicada como ${branch.upstream}.`,
        options: [
          {
            id: 'remote',
            label: 'Renomear local e no remoto',
            description: `Publica ${to}, passa a acompanhá-la e apaga ${branch.upstream}. Quem já baixou a branch antiga precisa trocar para a nova.`,
            recommended: true,
          },
          {
            id: 'local',
            label: 'Renomear só a local',
            description: `${branch.upstream} continua no remoto com o nome antigo.`,
          },
        ],
      });
      if (!choice) return;
      alsoRemote = choice === 'remote';
    }
    await this.write(
      `Renomeando ${name}`,
      'git:branchRename',
      { from: name, to, alsoRemote },
      `Branch ${name} renomeada para ${to}${alsoRemote ? ' (local e remoto)' : ''}`,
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

  /** `target` dá nome ao alvo no título (ex.: a branch clicada); padrão: o hash curto. */
  async createTag(sha: string, target = sha.slice(0, 7)): Promise<void> {
    const refs = this.store.refs();
    const result = await this.dialogs.tag({
      target,
      existing: refs?.tags.map((tag) => tag.name) ?? [],
      canPush: (refs?.remotes.length ?? 0) > 0,
    });
    if (!result) return;
    const { name, message, push } = result;
    const created = await this.write(
      'Criando tag',
      'git:tagCreate',
      { name, sha, ...(message ? { message } : {}) },
      push ? undefined : `Tag ${name} criada`,
    );
    if (created && push) await this.pushTag(name, `Tag ${name} criada e enviada`);
  }

  async pushTag(name: string, success = `Tag ${name} enviada`): Promise<boolean> {
    return this.write(`Push da tag ${name}`, 'git:tagPush', { name }, success);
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

  async cherryPick(sha: string): Promise<boolean> {
    const branch = this.store.repo()?.currentBranch ?? 'HEAD';
    const confirmed = await this.dialogs.confirm({
      title: `Cherry-pick de ${sha.slice(0, 7)} em ${branch}?`,
      message: `Cria um commit novo em ${branch} com as mudanças desse commit.`,
      confirmLabel: 'Fazer cherry-pick',
    });
    if (!confirmed) return false;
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

  /** Merge de `source` na branch atual. `confirmed` quando a pergunta já foi feita antes. */
  async merge(source: string, confirmed = false): Promise<void> {
    const current = this.store.repo()?.currentBranch;
    if (!current) {
      this.notifications.show('error', 'Faça checkout de uma branch antes do merge.');
      return;
    }
    if (
      !confirmed &&
      !(await this.dialogs.confirm({
        title: `Merge de ${source} em ${current}?`,
        message: `Os commits de ${source} entram em ${current}. Se houver conflitos, o resolvedor abre para você escolher o que fica; dá para abortar a qualquer momento.`,
        confirmLabel: 'Fazer merge',
      }))
    )
      return;
    const merged = await this.writeOrConflict(
      'Merge',
      'git:merge',
      { ref: source },
      `${source} mesclada em ${current}`,
    );
    // Se a branch tem Jenkins, a aba dela abre para acompanhar o build que o merge dispara.
    if (merged) this.bottomPanel.revealJenkins(current);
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
      await this.merge(source, true);
      return;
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

  // Pull e push de uma branch qualquer (clique direito)

  /**
   * Pull da branch. Antes de mexer em qualquer coisa busca o remoto e simula o merge;
   * se daria conflito, não faz nada e pergunta o que fazer.
   */
  async pullBranch(branch: string): Promise<void> {
    const status = await this.checkBranch(branch);
    if (!status) return;
    if (!status.upstream) {
      this.notifications.show(
        'info',
        status.remote
          ? `${branch} ainda não existe em ${status.remote}. Use Push para enviá-la.`
          : 'Este repositório não tem nenhum remote configurado.',
      );
      return;
    }
    if (!status.behind) {
      this.notifications.show('info', `${branch} já está atualizada com ${status.upstream}.`);
      return;
    }
    if (status.conflicts === false) {
      await this.write(
        `Pull de ${branch}`,
        'git:branchPull',
        { branch },
        status.ahead
          ? `Merge de ${status.upstream} em ${branch} feito`
          : `${branch} atualizada (${status.behind} ${plural(status.behind, 'commit', 'commits')})`,
      );
      return;
    }
    await this.askAboutConflict(status, 'pull');
  }

  /**
   * Push da branch. Se o remoto tem commits que ela não tem (o push seria recusado),
   * não envia nada e pergunta o que fazer.
   */
  async pushBranch(branch: string): Promise<void> {
    const status = await this.checkBranch(branch);
    if (!status) return;
    if (!status.remote) {
      this.notifications.show('error', 'Este repositório não tem nenhum remote configurado.');
      return;
    }
    if (status.upstream && !status.ahead && !status.behind) {
      this.notifications.show('info', `${branch} já está igual a ${status.upstream}.`);
      return;
    }
    if (status.upstream && !status.ahead) {
      // A branch voltou para um commit mais antigo (reset): só um push forçado envia isso.
      const commits = `${status.behind} ${plural(status.behind, 'commit', 'commits')}`;
      const choice = await this.dialogs.choose({
        title: `${branch} está atrás de ${status.upstream}`,
        message: `${branch} não tem commits novos: ${status.upstream} tem ${commits} que ela não tem. Se você voltou a branch para um commit anterior de propósito, só um push forçado leva essa versão para o remoto.`,
        options: [
          {
            id: 'pull',
            label: 'Fazer pull',
            description: `Traz os ${commits} do remoto para ${branch}, sem apagar nada.`,
            recommended: true,
          },
          FORCE_PUSH_OPTION(status.upstream),
        ],
      });
      if (choice === 'pull') await this.pullBranch(branch);
      else if (choice === 'force' && (await this.confirmProtectedTarget(status)))
        await this.pushNow(status, true);
      return;
    }
    if (!(await this.confirmProtectedTarget(status))) return;
    if (!status.behind) {
      await this.pushNow(status, false);
      return;
    }
    if (status.conflicts === false) {
      const choice = await this.dialogs.choose({
        title: `O remoto tem commits novos em ${branch}`,
        message: `${status.upstream} tem ${status.behind} ${plural(status.behind, 'commit', 'commits')} que ${branch} não tem, então o push seria recusado. Os dois juntam sem conflito.`,
        options: [
          {
            id: 'pull-push',
            label: 'Fazer pull e depois push',
            description: `Junta os commits do remoto em ${branch} (merge sem conflito) e envia.`,
            recommended: true,
          },
          FORCE_PUSH_OPTION(status.upstream!),
        ],
      });
      if (choice === 'pull-push') {
        if (await this.write(`Pull de ${branch}`, 'git:branchPull', { branch }))
          await this.pushNow({ ...status, behind: 0 }, false);
      } else if (choice === 'force') await this.pushNow(status, true);
      return;
    }
    await this.askAboutConflict(status, 'push');
  }

  /** Push para develop, master etc.: confirma, a menos que o usuário tenha dispensado. */
  private async confirmProtectedTarget(status: BranchSyncStatus): Promise<boolean> {
    const target =
      status.upstream && status.remote
        ? status.upstream.slice(status.remote.length + 1)
        : status.branch;
    if (!(await this.protectedBranches.needsConfirmation(target))) return true;
    const answer = await this.dialogs.protectedPush({
      branch: status.branch,
      target,
      upstream: status.upstream,
      commits: status.ahead,
    });
    if (answer.dontAskAgain) await this.protectedBranches.dontAskAgain(target);
    return answer.confirmed;
  }

  private async checkBranch(branch: string): Promise<BranchSyncStatus | null> {
    const repo = this.store.repo();
    if (!repo) return null;
    const status = await this.run(`Verificando ${branch}`, () =>
      this.api.invoke('git:branchCheck', { repoId: repo.id, branch }),
    );
    return status && typeof status === 'object' ? status : null;
  }

  private async pushNow(status: BranchSyncStatus, force: boolean): Promise<boolean> {
    const { branch } = status;
    if (force && !(await this.confirmForcePush(status))) return false;
    return this.write(
      force ? `Push forçado de ${branch}` : `Push de ${branch}`,
      'git:branchPush',
      { branch, force },
      force ? `${branch} enviada (sobrescreveu o remoto)` : `${branch} enviada`,
    );
  }

  /** Última barreira antes de apagar commits do remoto: mostra exatamente quais se perdem. */
  private async confirmForcePush(status: BranchSyncStatus): Promise<boolean> {
    const { branch, upstream, behind, remoteCommits } = status;
    const listed = remoteCommits.map(
      (commit) => `${commit.sha}  ${commit.subject} — ${commit.author}`,
    );
    if (behind > remoteCommits.length) listed.push(`… e mais ${behind - remoteCommits.length}`);
    const choice = await this.dialogs.choose({
      title: `Sobrescrever ${upstream}?`,
      message:
        `O push forçado substitui ${upstream} pela sua versão de ${branch}. ` +
        `${behind === 1 ? 'Este commit existe' : `Estes ${behind} commits existem`} só no remoto e ` +
        `${behind === 1 ? 'será apagado' : 'serão apagados'} de lá, para você e para todos que usam o repositório:`,
      details: listed,
      options: [
        {
          id: 'force',
          label: 'Sim, sobrescrever o remoto',
          description:
            'Usa --force-with-lease: se alguém enviar algo novo enquanto isso, o push é recusado em vez de apagar também.',
          danger: true,
        },
      ],
    });
    return choice === 'force';
  }

  /** O pull (ou o pull necessário antes do push) daria conflito: pergunta o que fazer. */
  private async askAboutConflict(
    status: BranchSyncStatus,
    operation: 'pull' | 'push',
  ): Promise<void> {
    const { branch, upstream } = status;
    const unknown = status.conflicts === null;
    const choice = await this.dialogs.choose({
      title: unknown
        ? `${branch} e ${upstream} divergiram`
        : `Juntar ${branch} com ${upstream} daria conflito`,
      message:
        (operation === 'push'
          ? `O push foi cancelado: o remoto tem ${status.behind} ${plural(status.behind, 'commit', 'commits')} que ${branch} não tem. `
          : `O pull foi cancelado antes de mexer em qualquer coisa. `) +
        (unknown
          ? 'Não foi possível prever se haverá conflitos (Git antigo).'
          : 'Estes arquivos foram alterados dos dois lados:'),
      details: status.conflictedFiles,
      options: [
        {
          id: 'resolve',
          label: 'Fazer o merge e resolver os conflitos',
          description:
            (status.isCurrent
              ? `Faz o merge de ${upstream}`
              : `Faz checkout de ${branch}, faz o merge de ${upstream}`) +
            ' e abre o resolvedor de conflitos.' +
            (operation === 'push' ? ' Depois de concluir, faça o push.' : ''),
          recommended: true,
        },
        {
          id: 'theirs',
          label: `Ficar com a versão do remoto`,
          description:
            `${branch} passa a ser igual a ${upstream}. Descarta ${status.ahead} ${plural(status.ahead, 'commit local', 'commits locais')}` +
            (status.isCurrent ? ' e as alterações não commitadas.' : '.'),
          danger: true,
        },
        ...(operation === 'push' ? [FORCE_PUSH_OPTION(upstream!)] : []),
      ],
    });
    if (choice === 'resolve') await this.mergeUpstream(status);
    else if (choice === 'theirs') await this.takeRemote(status);
    else if (choice === 'force') await this.pushNow(status, true);
  }

  private async mergeUpstream({ branch, upstream, isCurrent }: BranchSyncStatus): Promise<void> {
    if (!isCurrent && !(await this.checkout(branch, 'local'))) return;
    await this.writeOrConflict(
      'Merge',
      'git:merge',
      { ref: upstream! },
      `Merge de ${upstream} em ${branch} feito`,
    );
  }

  private async takeRemote({
    branch,
    upstream,
    upstreamSha,
    isCurrent,
  }: BranchSyncStatus): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: `Descartar o que só existe em ${branch}?`,
      message: `${branch} vai apontar para ${upstream}. Commits que só existem na branch local deixam de ter branch.`,
      confirmLabel: 'Ficar com o remoto',
      danger: true,
    });
    if (!confirmed) return;
    if (isCurrent)
      await this.write(
        'Reset',
        'git:reset',
        { sha: upstreamSha!, mode: 'hard' },
        `${branch} agora é igual a ${upstream}`,
      );
    else
      await this.write(
        'Reset de branch',
        'git:branchMove',
        { name: branch, target: upstream! },
        `${branch} agora é igual a ${upstream}`,
      );
  }

  /** Conclui o merge/rebase/cherry-pick/revert em andamento depois de resolver os conflitos. */
  async continueOperation(): Promise<void> {
    const repo = this.store.repo();
    const merging = repo?.state === 'merging' ? repo.currentBranch : null;
    const done = await this.writeOrConflict(
      'Continuando',
      'git:operationContinue',
      {},
      'Operação concluída',
    );
    // Merge concluído depois dos conflitos: a aba do Jenkins da branch abre, como no merge direto.
    if (done && merging && this.store.repo()?.state === 'clean')
      this.bottomPanel.revealJenkins(merging);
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

  /** Aplica o stash e o mantém na lista: só sai dela por "Excluir". */
  stashApply(index = 0): Promise<boolean> {
    return this.write(
      'Aplicando stash',
      'git:stashApply',
      { index },
      'Stash aplicado (continua na lista)',
    );
  }

  async stashRename(stash: Stash): Promise<void> {
    const current = stash.message.replace(/^(?:WIP on|On) [^:]+: /, '');
    const message = await this.dialogs.prompt({
      title: `Renomear stash@{${stash.index}}`,
      label: 'Nova mensagem',
      confirmLabel: 'Renomear',
      initialValue: current,
    });
    if (!message?.trim() || message.trim() === current) return;
    await this.write(
      'Renomeando stash',
      'git:stashRename',
      { index: stash.index, message: message.trim() },
      'Stash renomeado',
    );
  }

  async stashDrop(stash: Stash): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: `Excluir stash@{${stash.index}}?`,
      message: `"${stash.message}" será apagado e as alterações guardadas nele serão perdidas.`,
      confirmLabel: 'Excluir',
      danger: true,
    });
    if (confirmed)
      await this.write(
        'Excluindo stash',
        'git:stashDrop',
        { index: stash.index },
        'Stash excluído',
      );
  }

  // Remotos

  fetch(): Promise<boolean> {
    return this.write('Fetch', 'git:fetch', {}, 'Fetch concluído');
  }

  /** Botão Pull: na branch atual, com a mesma verificação de conflito do clique direito. */
  async pull(): Promise<void> {
    const branch = this.store.repo()?.currentBranch;
    if (branch) await this.pullBranch(branch);
    else await this.write('Pull', 'git:pull', {}, 'Pull concluído');
  }

  /** Botão Push: nunca sobrescreve o remoto sem perguntar. */
  async push(): Promise<void> {
    const branch = this.store.repo()?.currentBranch;
    if (branch) await this.pushBranch(branch);
    else await this.write('Push', 'git:push', {}, 'Push concluído');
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
  ): Promise<boolean> {
    const repo = this.store.repo();
    if (!repo) return false;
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
      const first = this.store.status()?.conflicted[0];
      if (first) void this.store.openConflict(first.path);
    } else {
      this.notifications.show('error', errorMessage(failure));
    }
    return !failure;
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

const MAX_LISTED_FILES = 12;

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Lista longa vira os primeiros + "e mais N". */
function listForDialog(paths: readonly string[]): string[] {
  return paths.length > MAX_LISTED_FILES
    ? [...paths.slice(0, MAX_LISTED_FILES), `… e mais ${paths.length - MAX_LISTED_FILES}`]
    : [...paths];
}
