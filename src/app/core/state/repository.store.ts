import { computed, inject, Injectable, signal } from '@angular/core';
import { parseUnifiedDiff } from '../../../../shared/git/diff';
import { computeGraph } from '../../../../shared/git/graph';
import type {
  Commit,
  CommitDetail,
  ConflictInfo,
  DiffTarget,
  FileChange,
  FileContent,
  RecentRepo,
  RepoInfo,
  RepoRefs,
  StatusResult,
} from '../../../../shared/types';
import { CAPYGIT_API, errorMessage } from '../api/capygit-api';
import { NotificationsStore } from '../notifications/notifications.store';
import { preferences } from '../preferences/preferences';

export const LOG_PAGE_SIZE = 400;
/** Até 4.000 commits atrás ao procurar o commit de uma branch ou tag. */
const MAX_REVEAL_PAGES = 10;
const REFRESH_DEBOUNCE_MS = 150;
const OPEN_TABS_KEY = 'capygit.abas';

interface SavedTabs {
  readonly paths: readonly string[];
  readonly active: string | null;
}

export type Selection =
  { readonly kind: 'wip' } | { readonly kind: 'commit'; readonly sha: string };

export interface DiffRequest {
  readonly target: DiffTarget;
  readonly file: FileChange;
}

/**
 * Estado do repositório aberto: histórico, status, refs, seleção e diff. Só lê dados;
 * as operações que alteram o repositório ficam em `GitActions`.
 */
@Injectable({ providedIn: 'root' })
export class RepositoryStore {
  private readonly api = inject(CAPYGIT_API);
  private readonly notifications = inject(NotificationsStore);
  /** Descarta respostas que chegam depois de trocar de repositório. */
  private generation = 0;
  /** Pergunta se pode sair do editor de arquivo quando há edições não salvas. */
  private leaveGuard: (() => Promise<boolean>) | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;

  /** Repositórios abertos em abas, na ordem em que foram abertos. */
  readonly tabs = signal<readonly RepoInfo[]>([]);
  /** Repositório da aba ativa; `null` mostra a tela inicial. */
  readonly repo = signal<RepoInfo | null>(null);
  readonly recent = signal<readonly RecentRepo[]>([]);
  readonly commits = signal<readonly Commit[]>([]);
  readonly hasMoreCommits = signal(false);
  readonly status = signal<StatusResult | null>(null);
  readonly refs = signal<RepoRefs | null>(null);
  readonly selection = signal<Selection | null>(null);
  /** Muda a cada pedido para mostrar um commit na árvore, mesmo que ele já esteja selecionado. */
  readonly revealRequest = signal(0);
  readonly detail = signal<CommitDetail | null>(null);
  readonly diffRequest = signal<DiffRequest | null>(null);
  /** Arquivo aberto no resolvedor de conflitos (no lugar da árvore). */
  readonly conflictPath = signal<string | null>(null);
  readonly diff = signal<string | null>(null);
  readonly loading = signal(false);

  readonly parsedDiff = computed(() => {
    const patch = this.diff();
    return patch === null ? null : parseUnifiedDiff(patch);
  });
  readonly graph = computed(() => computeGraph(this.commits(), this.repo()?.headSha));
  readonly changeCount = computed(() => {
    const status = this.status();
    return status ? status.staged.length + status.unstaged.length + status.conflicted.length : 0;
  });
  readonly localBranches = computed(
    () => this.refs()?.branches.filter((branch) => !branch.isRemote) ?? [],
  );
  readonly remoteBranches = computed(
    () => this.refs()?.branches.filter((branch) => branch.isRemote) ?? [],
  );
  readonly stashes = computed(() => this.refs()?.stashes ?? []);
  /** Stash selecionado na lateral: os detalhes mostram os arquivos dele. */
  readonly selectedStash = computed(() => {
    const selection = this.selection();
    return selection?.kind === 'commit'
      ? (this.stashes().find((stash) => stash.sha === selection.sha) ?? null)
      : null;
  });

  constructor() {
    this.api.on('repo:changed', ({ repoId }) => {
      if (repoId === this.repo()?.id) this.scheduleRefresh();
    });
  }

  async loadRecent(): Promise<void> {
    this.recent.set(await this.api.invoke('repo:recent'));
  }

  /** Abre o repositório numa aba (ou volta para a aba dele, se já estiver aberto). */
  async show(repo: RepoInfo): Promise<void> {
    this.tabs.update((tabs) =>
      tabs.some((tab) => tab.id === repo.id)
        ? tabs.map((tab) => (tab.id === repo.id ? repo : tab))
        : [...tabs, repo],
    );
    await this.activate(repo);
    void this.loadRecent();
  }

  async activate(repo: RepoInfo): Promise<void> {
    if (this.repo()?.id === repo.id) return;
    if (!(await this.canLeaveEditor())) return;
    this.resetView(repo);
    this.saveTabs();
    this.loading.set(true);
    await this.refresh();
    this.loading.set(false);
  }

  /** Muda a aba de lugar (arrastar); a ordem nova é lembrada na próxima sessão. */
  moveTab(from: number, to: number): void {
    const tabs = [...this.tabs()];
    if (from === to || !tabs[from] || to < 0 || to >= tabs.length) return;
    const [moved] = tabs.splice(from, 1);
    tabs.splice(to, 0, moved);
    this.tabs.set(tabs);
    this.saveTabs();
  }

  /** Mostra a tela inicial sem fechar as abas, para abrir mais um repositório. */
  async goHome(): Promise<void> {
    if (!(await this.canLeaveEditor())) return;
    this.resetView(null);
    this.saveTabs();
    void this.loadRecent();
  }

  async close(): Promise<void> {
    const repo = this.repo();
    if (repo) await this.closeTab(repo.id);
  }

  async closeTab(repoId: string): Promise<void> {
    if (this.repo()?.id === repoId && !(await this.canLeaveEditor())) return;
    const tabs = this.tabs();
    const index = tabs.findIndex((tab) => tab.id === repoId);
    if (index === -1) return;
    const remaining = tabs.filter((tab) => tab.id !== repoId);
    this.tabs.set(remaining);
    void this.api.invoke('repo:close', { repoId });
    if (this.repo()?.id === repoId) {
      const neighbor = remaining[Math.min(index, remaining.length - 1)];
      if (neighbor) await this.activate(neighbor);
      else await this.goHome();
    }
    this.saveTabs();
  }

  /** Reabre as abas da última sessão; as que não abrem mais (pasta apagada) são ignoradas. */
  async restoreTabs(): Promise<void> {
    const saved = readSavedTabs();
    if (!saved) return;
    const opened: RepoInfo[] = [];
    for (const path of saved.paths) {
      try {
        const result = await this.api.invoke('repo:openPath', { path });
        if (result.kind === 'opened') opened.push(result.repo);
      } catch {
        // Repositório que sumiu do disco ou da lista de recentes: a aba não volta.
      }
    }
    if (!opened.length) return;
    this.tabs.set(opened);
    const active = opened.find((tab) => tab.path === saved.active);
    if (active) await this.activate(active);
    else this.saveTabs();
    void this.loadRecent();
  }

  private resetView(repo: RepoInfo | null): void {
    this.generation++;
    this.repo.set(repo);
    this.commits.set([]);
    this.hasMoreCommits.set(false);
    this.status.set(null);
    this.refs.set(null);
    this.selection.set(null);
    this.detail.set(null);
    this.clearDiff();
  }

  private saveTabs(): void {
    const saved: SavedTabs = {
      paths: this.tabs().map((tab) => tab.path),
      active: this.repo()?.path ?? null,
    };
    try {
      preferences.set(OPEN_TABS_KEY, JSON.stringify(saved));
    } catch {
      // Sem armazenamento disponível, as abas só não sobrevivem ao reinício.
    }
  }

  scheduleRefresh(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh(), REFRESH_DEBOUNCE_MS);
  }

  async refresh(): Promise<void> {
    const repo = this.repo();
    if (!repo) return;
    const generation = this.generation;
    const repoId = repo.id;
    try {
      const limit = Math.max(this.commits().length, LOG_PAGE_SIZE);
      const [info, status, refs, commits] = await Promise.all([
        this.api.invoke('repo:info', { repoId }),
        this.api.invoke('git:status', { repoId }),
        this.api.invoke('git:refs', { repoId }),
        this.api.invoke('git:log', { repoId, skip: 0, limit }),
      ]);
      if (generation !== this.generation) return;
      this.repo.set(info);
      this.tabs.update((tabs) => tabs.map((tab) => (tab.id === info.id ? info : tab)));
      this.status.set(status);
      this.refs.set(refs);
      this.commits.set(commits);
      this.hasMoreCommits.set(commits.length === limit);
      this.keepSelectionValid();
      if (this.diffRequest()?.target.kind === 'working') void this.reloadDiff();
    } catch (error) {
      if (generation === this.generation) this.notifications.show('error', errorMessage(error));
    }
  }

  async loadMoreCommits(): Promise<void> {
    const repo = this.repo();
    if (!repo || !this.hasMoreCommits() || this.loading()) return;
    const generation = this.generation;
    this.loading.set(true);
    try {
      const skip = this.commits().length;
      const page = await this.api.invoke('git:log', {
        repoId: repo.id,
        skip,
        limit: LOG_PAGE_SIZE,
      });
      if (generation !== this.generation) return;
      this.commits.update((commits) => [...commits, ...page]);
      this.hasMoreCommits.set(page.length === LOG_PAGE_SIZE);
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * Seleciona um commit e garante que ele esteja carregado na árvore (para a árvore rolar até ele),
   * buscando mais páginas do log se preciso. Desiste depois de MAX_REVEAL_PAGES páginas.
   */
  async revealCommit(sha: string): Promise<void> {
    for (let page = 0; page < MAX_REVEAL_PAGES; page++) {
      if (this.commits().some((commit) => commit.sha === sha) || !this.hasMoreCommits()) break;
      const loaded = this.commits().length;
      await this.loadMoreCommits();
      if (this.commits().length === loaded) break;
    }
    if (!this.commits().some((commit) => commit.sha === sha)) {
      this.notifications.show(
        'info',
        'Esse commit está longe demais no histórico para mostrar na árvore.',
      );
      return;
    }
    await this.select({ kind: 'commit', sha });
    this.revealRequest.update((count) => count + 1);
  }

  async select(selection: Selection): Promise<void> {
    if (!(await this.canLeaveEditor())) return;
    this.selection.set(selection);
    this.detail.set(null);
    this.clearDiff();
    if (selection.kind !== 'commit') return;
    const repo = this.repo();
    if (!repo) return;
    try {
      const detail = await this.api.invoke('git:commitDetail', {
        repoId: repo.id,
        sha: selection.sha,
      });
      const current = this.selection();
      if (current?.kind === 'commit' && current.sha === selection.sha) this.detail.set(detail);
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }

  async openDiff(request: DiffRequest): Promise<void> {
    if (!(await this.canLeaveEditor())) return;
    this.conflictPath.set(null);
    this.diffRequest.set(request);
    this.diff.set(null);
    await this.reloadDiff();
  }

  private async reloadDiff(): Promise<void> {
    const repo = this.repo();
    const request = this.diffRequest();
    if (!repo || !request) return;
    try {
      const patch = await this.api.invoke('git:diff', {
        repoId: repo.id,
        target: request.target,
        path: request.file.path,
        oldPath: request.file.oldPath,
      });
      if (this.diffRequest() === request) this.diff.set(patch);
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }

  async openConflict(path: string): Promise<void> {
    if (!(await this.canLeaveEditor())) return;
    this.clearDiff();
    this.conflictPath.set(path);
  }

  /** Fecha o visualizador de arquivo e volta para a árvore de commits. */
  async closeDiff(): Promise<void> {
    if (await this.canLeaveEditor()) this.clearDiff();
  }

  /** O editor de arquivo registra aqui a pergunta "descartar edições?"; `null` remove. */
  setLeaveGuard(guard: (() => Promise<boolean>) | null): void {
    this.leaveGuard = guard;
  }

  private canLeaveEditor(): Promise<boolean> {
    return this.leaveGuard?.() ?? Promise.resolve(true);
  }

  async conflictInfo(path: string): Promise<ConflictInfo | null> {
    const repo = this.repo();
    if (!repo) return null;
    return this.api.invoke('git:conflictInfo', { repoId: repo.id, path });
  }

  async readFile(request: DiffRequest): Promise<FileContent> {
    const repo = this.repo();
    if (!repo) return { kind: 'missing' };
    return this.api.invoke('git:fileContent', {
      repoId: repo.id,
      target: request.target,
      path: request.file.path,
    });
  }

  private clearDiff(): void {
    this.diffRequest.set(null);
    this.diff.set(null);
    this.conflictPath.set(null);
  }

  /** Depois de um reset ou de um WIP commitado, a seleção pode apontar para algo que sumiu. */
  private keepSelectionValid(): void {
    const selection = this.selection();
    if (selection?.kind === 'wip' && this.changeCount() === 0) this.selection.set(null);
    if (
      selection?.kind === 'commit' &&
      !this.commits().some((commit) => commit.sha === selection.sha) &&
      !this.stashes().some((stash) => stash.sha === selection.sha)
    ) {
      this.selection.set(null);
      this.detail.set(null);
    }
    const request = this.diffRequest();
    if (request?.target.kind === 'working' && !this.isStillChanged(request.file.path))
      this.clearDiff();
    // Resolvido por fora (ou concluído): o resolvedor não tem mais o que mostrar.
    const conflict = this.conflictPath();
    if (conflict && !this.status()?.conflicted.some((file) => file.path === conflict))
      this.conflictPath.set(null);
  }

  private isStillChanged(path: string): boolean {
    const status = this.status();
    return (
      !!status &&
      [...status.staged, ...status.unstaged, ...status.conflicted].some(
        (file) => file.path === path,
      )
    );
  }
}

function readSavedTabs(): SavedTabs | null {
  try {
    const saved: unknown = JSON.parse(preferences.get(OPEN_TABS_KEY) ?? 'null');
    if (
      typeof saved === 'object' &&
      saved !== null &&
      Array.isArray((saved as SavedTabs).paths) &&
      (saved as SavedTabs).paths.every((path) => typeof path === 'string')
    ) {
      const { paths, active } = saved as SavedTabs;
      return { paths, active: typeof active === 'string' ? active : null };
    }
  } catch {
    // Valor corrompido: começa sem abas.
  }
  return null;
}
