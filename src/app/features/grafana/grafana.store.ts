import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import type {
  GrafanaBranchState,
  GrafanaConfigView,
  GrafanaQuery,
  GrafanaService,
} from '../../../../shared/types';
import { CAPYGIT_API, errorMessage } from '../../core/api/capygit-api';
import { RepositoryStore } from '../../core/state/repository.store';

const SELECTED_KEY = 'capygit.grafana.servico';

function readSelected(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SELECTED_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/**
 * Serviços do Grafana (logs do Loki) de cada branch do repositório aberto. O Grafana só é
 * consultado quando uma aba "Grafana · branch" é aberta; a busca automática roda nessa hora.
 */
@Injectable({ providedIn: 'root' })
export class GrafanaStore {
  private readonly api = inject(CAPYGIT_API);
  private readonly repository = inject(RepositoryStore);

  readonly config = signal<GrafanaConfigView | null>(null);
  /** Estado de cada branch já aberta neste repositório. */
  private readonly states = signal<Readonly<Record<string, GrafanaBranchState>>>({});
  private readonly loadingBranches = signal<ReadonlySet<string>>(new Set());
  /** Serviço escolhido em cada aba, por repositório e branch, lembrado entre sessões. */
  private readonly selected = signal<Record<string, string>>(readSelected());

  private readonly repoPath = computed(() => this.repository.repo()?.path ?? null);

  constructor() {
    // Trocar de repositório esquece os estados: as abas são de outro projeto.
    effect(() => {
      this.repoPath();
      untracked(() => this.states.set({}));
    });
    void this.loadConfig();
  }

  async loadConfig(): Promise<void> {
    try {
      this.config.set(await this.api.invoke('grafana:config'));
    } catch {
      // Fora do Electron (interface no navegador): sem Grafana.
    }
  }

  state(branch: string): GrafanaBranchState | null {
    return this.states()[branch] ?? null;
  }

  isLoading(branch: string): boolean {
    return this.loadingBranches().has(branch);
  }

  /** Serviços gravados da branch e, se faltar algum, a busca automática no Loki. */
  async load(branch: string): Promise<void> {
    const repoId = this.repository.repo()?.id;
    if (!repoId || this.isLoading(branch)) return;
    this.loadingBranches.update((set) => new Set(set).add(branch));
    try {
      const state = await this.api.invoke('grafana:services', { repoId, branch });
      if (this.repository.repo()?.id !== repoId) return;
      this.states.update((states) => ({ ...states, [branch]: state }));
    } catch (error) {
      this.states.update((states) => ({
        ...states,
        [branch]: { kind: 'unreachable', message: errorMessage(error), services: [] },
      }));
    } finally {
      this.loadingBranches.update((set) => {
        const next = new Set(set);
        next.delete(branch);
        return next;
      });
    }
  }

  /** Recarrega todas as branches já abertas (depois de configurar ou importar). */
  async reloadAll(): Promise<void> {
    await Promise.all(Object.keys(this.states()).map((branch) => this.load(branch)));
  }

  selectedName(branch: string): string | null {
    const path = this.repoPath();
    return path ? (this.selected()[`${path}|${branch}`] ?? null) : null;
  }

  select(branch: string, name: string): void {
    const path = this.repoPath();
    if (!path) return;
    this.selected.update((selected) => ({ ...selected, [`${path}|${branch}`]: name }));
    localStorage.setItem(SELECTED_KEY, JSON.stringify(this.selected()));
  }

  async saveService(service: GrafanaService): Promise<void> {
    const repoId = this.repository.repo()?.id;
    if (!repoId) return;
    await this.api.invoke('grafana:saveService', { repoId, service });
    this.select(service.branch, service.name);
    await this.load(service.branch);
  }

  async removeService(branch: string, name: string): Promise<void> {
    const repoId = this.repository.repo()?.id;
    if (!repoId) return;
    await this.api.invoke('grafana:removeService', { repoId, branch, name });
    await this.load(branch);
  }

  async ignoreJob(branch: string, jenkinsJob: string): Promise<void> {
    const repoId = this.repository.repo()?.id;
    if (!repoId) return;
    await this.api.invoke('grafana:ignoreJob', { repoId, jenkinsJob });
    await this.load(branch);
  }

  datasources() {
    return this.api.invoke('grafana:datasources');
  }

  labels(datasource: string) {
    return this.api.invoke('grafana:labels', { datasource });
  }

  labelValues(datasource: string, label: string) {
    return this.api.invoke('grafana:labelValues', { datasource, label });
  }

  query(request: GrafanaQuery) {
    return this.api.invoke('grafana:query', request);
  }

  open(request: GrafanaQuery) {
    return this.api.invoke('grafana:open', request);
  }

  exportAll() {
    return this.api.invoke('grafana:export');
  }

  async importAll() {
    const result = await this.api.invoke('grafana:import');
    if (result) await this.reloadAll();
    return result;
  }
}
