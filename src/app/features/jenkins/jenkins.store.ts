import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import type { JenkinsConfigView, JenkinsJob, JenkinsStatus } from '../../../../shared/types';
import { CAPYGIT_API, errorMessage } from '../../core/api/capygit-api';
import { RepositoryStore } from '../../core/state/repository.store';

export const JENKINS_REFRESH_MS = 10_000;

/** Grupo de jobs de uma branch: vira uma aba "Jenkins · branch" no painel de baixo. */
export interface JenkinsGroup {
  /** `null` reúne os jobs cuja branch não deu para descobrir. */
  readonly branch: string | null;
  readonly label: string;
  readonly jobs: readonly JenkinsJob[];
  readonly running: boolean;
  readonly failed: boolean;
}

/** Branches principais primeiro, na ordem em que costumam ser promovidas. */
const BRANCH_ORDER = ['master', 'main', 'develop', 'develop-teste'];

export function groupByBranch(jobs: readonly JenkinsJob[]): JenkinsGroup[] {
  const groups = new Map<string | null, JenkinsJob[]>();
  for (const job of jobs) groups.set(job.branch, [...(groups.get(job.branch) ?? []), job]);
  const rank = (branch: string | null) => {
    if (branch === null) return Number.MAX_SAFE_INTEGER;
    const index = BRANCH_ORDER.indexOf(branch);
    return index === -1 ? BRANCH_ORDER.length : index;
  };
  return [...groups]
    .sort(([a], [b]) => rank(a) - rank(b) || (a ?? '').localeCompare(b ?? ''))
    .map(([branch, list]) => ({
      branch,
      label: `Jenkins · ${branch ?? 'outras'}`,
      jobs: [...list].sort((a, b) => a.name.localeCompare(b.name)),
      running: list.some((job) => job.lastBuild?.building),
      failed: list.some(
        (job) =>
          !job.lastBuild?.building &&
          (job.lastBuild?.result === 'FAILURE' || job.lastBuild?.result === 'UNSTABLE'),
      ),
    }));
}

/**
 * Último build dos jobs do Jenkins ligados ao repositório aberto, consultado a cada 10 s.
 * Com a janela escondida (minimizada ou em outra área de trabalho), pausa e retoma ao voltar.
 */
@Injectable({ providedIn: 'root' })
export class JenkinsStore {
  private readonly api = inject(CAPYGIT_API);
  private readonly repository = inject(RepositoryStore);

  readonly config = signal<JenkinsConfigView | null>(null);
  readonly status = signal<JenkinsStatus | null>(null);
  /** Jobs da última consulta que deu certo: continuam na tela se a VPN cair. */
  private readonly lastJobs = signal<readonly JenkinsJob[]>([]);
  readonly loading = signal(false);
  readonly checkedAt = signal<number | null>(null);

  /** Todos os jobs do repositório, inclusive os escondidos (para "Gerenciar jobs"). */
  readonly allJobs = this.lastJobs.asReadonly();
  readonly groups = computed(() => groupByBranch(this.lastJobs().filter((job) => job.visible)));
  readonly unreachable = computed(() => {
    const status = this.status();
    return status?.kind === 'unreachable' ? status.message : null;
  });

  private inFlight = false;
  private readonly repoId = computed(() => this.repository.repo()?.id ?? null);

  constructor() {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void this.refresh();
    }, JENKINS_REFRESH_MS);
    const onVisible = () => {
      const stale = Date.now() - (this.checkedAt() ?? 0) >= JENKINS_REFRESH_MS;
      if (document.visibilityState === 'visible' && stale) void this.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    });

    // Trocar de repositório limpa a lista e consulta na hora. Depende só do id: as recargas
    // do mesmo repositório (depois de fetch, commit…) não podem apagar as abas do Jenkins.
    effect(() => {
      const repoId = this.repoId();
      untracked(() => {
        this.status.set(null);
        this.lastJobs.set([]);
        this.checkedAt.set(null);
        if (repoId) void this.refresh();
      });
    });
    void this.loadConfig();
  }

  async loadConfig(): Promise<void> {
    try {
      this.config.set(await this.api.invoke('jenkins:config'));
    } catch {
      // Fora do Electron (interface no navegador): sem Jenkins.
    }
  }

  async refresh(): Promise<void> {
    const repoId = this.repository.repo()?.id;
    if (!repoId || this.inFlight) return;
    this.inFlight = true;
    this.loading.set(true);
    try {
      const status = await this.api.invoke('jenkins:status', { repoId });
      // O usuário pode ter trocado de aba enquanto a resposta vinha.
      if (this.repository.repo()?.id !== repoId) return;
      this.status.set(status);
      if (status.kind === 'ok') this.lastJobs.set(status.jobs);
      if (status.kind === 'unconfigured') this.lastJobs.set([]);
    } catch (error) {
      this.status.set({ kind: 'unreachable', message: errorMessage(error) });
    } finally {
      this.inFlight = false;
      this.loading.set(false);
      this.checkedAt.set(Date.now());
    }
  }

  /** Valida no Jenkins (existe, não repetido) e grava no arquivo do projeto. */
  async addJob(job: string, branch: string): Promise<void> {
    const repoId = this.repository.repo()?.id;
    if (!repoId) return;
    await this.api.invoke('jenkins:addJob', { repoId, job, branch });
    await this.refreshNow();
  }

  async removeJob(job: string): Promise<void> {
    const repoId = this.repository.repo()?.id;
    if (!repoId) return;
    await this.api.invoke('jenkins:removeJob', { repoId, job });
    await this.refreshNow();
  }

  async setVisible(job: string, visible: boolean): Promise<void> {
    const repoId = this.repository.repo()?.id;
    if (!repoId) return;
    // Muda na tela na hora; a consulta seguinte confirma o que foi gravado.
    this.lastJobs.update((jobs) =>
      jobs.map((item) => (item.name === job ? { ...item, visible } : item)),
    );
    await this.api.invoke('jenkins:setVisible', { repoId, job, visible });
    await this.refreshNow();
  }

  runs(jobUrl: string) {
    return this.api.invoke('jenkins:runs', { jobUrl });
  }

  log(buildUrl: string) {
    return this.api.invoke('jenkins:log', { buildUrl });
  }

  /** Grava num arquivo os jobs de todos os repositórios recentes. */
  exportAll() {
    return this.api.invoke('jenkins:export');
  }

  /** Atualiza já, esperando a consulta em andamento terminar se houver uma. */
  private async refreshNow(): Promise<void> {
    while (this.inFlight) await new Promise((resolve) => setTimeout(resolve, 100));
    await this.refresh();
  }

  async open(url: string): Promise<void> {
    await this.api.invoke('jenkins:open', { url });
  }
}
