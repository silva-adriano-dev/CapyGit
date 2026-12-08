import { computed, inject, Injectable, signal } from '@angular/core';
import { computeGraph } from '../../../../shared/git/graph';
import type {
  Commit,
  CommitDetail,
  DiffTarget,
  FileChange,
  RecentRepo,
  RepoInfo,
  RepoRefs,
  StatusResult,
} from '../../../../shared/types';
import { CAPYGIT_API, errorMessage } from '../api/capygit-api';
import { NotificationsStore } from '../notifications/notifications.store';

export const LOG_PAGE_SIZE = 400;
const REFRESH_DEBOUNCE_MS = 150;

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
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;

  readonly repo = signal<RepoInfo | null>(null);
  readonly recent = signal<readonly RecentRepo[]>([]);
  readonly commits = signal<readonly Commit[]>([]);
  readonly hasMoreCommits = signal(false);
  readonly status = signal<StatusResult | null>(null);
  readonly refs = signal<RepoRefs | null>(null);
  readonly selection = signal<Selection | null>(null);
  readonly detail = signal<CommitDetail | null>(null);
  readonly diffRequest = signal<DiffRequest | null>(null);
  readonly diff = signal<string | null>(null);
  readonly loading = signal(false);

  readonly graph = computed(() => computeGraph(this.commits()));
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

  constructor() {
    this.api.on('repo:changed', ({ repoId }) => {
      if (repoId === this.repo()?.id) this.scheduleRefresh();
    });
  }

  async loadRecent(): Promise<void> {
    this.recent.set(await this.api.invoke('repo:recent'));
  }

  async show(repo: RepoInfo): Promise<void> {
    const previous = this.repo();
    if (previous && previous.id !== repo.id)
      void this.api.invoke('repo:close', { repoId: previous.id });
    this.generation++;
    this.repo.set(repo);
    this.commits.set([]);
    this.status.set(null);
    this.refs.set(null);
    this.selection.set(null);
    this.detail.set(null);
    this.clearDiff();
    this.loading.set(true);
    await this.refresh();
    this.loading.set(false);
    void this.loadRecent();
  }

  async close(): Promise<void> {
    const repo = this.repo();
    if (!repo) return;
    this.generation++;
    await this.api.invoke('repo:close', { repoId: repo.id });
    this.repo.set(null);
    this.commits.set([]);
    this.selection.set(null);
    this.detail.set(null);
    this.clearDiff();
    await this.loadRecent();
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

  async select(selection: Selection): Promise<void> {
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

  private clearDiff(): void {
    this.diffRequest.set(null);
    this.diff.set(null);
  }

  /** Depois de um reset ou de um WIP commitado, a seleção pode apontar para algo que sumiu. */
  private keepSelectionValid(): void {
    const selection = this.selection();
    if (selection?.kind === 'wip' && this.changeCount() === 0) this.selection.set(null);
    if (
      selection?.kind === 'commit' &&
      !this.commits().some((commit) => commit.sha === selection.sha)
    ) {
      this.selection.set(null);
      this.detail.set(null);
    }
    const request = this.diffRequest();
    if (request?.target.kind === 'working' && !this.isStillChanged(request.file.path))
      this.clearDiff();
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
