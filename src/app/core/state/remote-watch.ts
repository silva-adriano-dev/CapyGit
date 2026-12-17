import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { CAPYGIT_API, errorMessage } from '../api/capygit-api';
import { NotificationsStore } from '../notifications/notifications.store';
import { GitActions } from './git-actions';
import { RepositoryStore } from './repository.store';
import { preferences } from '../preferences/preferences';

/** Intervalos que o usuário pode escolher para a verificação periódica; 0 desliga. */
export const CHECK_INTERVALS_S = [30, 60, 120, 300, 600, 0] as const;
export type CheckInterval = (typeof CHECK_INTERVALS_S)[number];
const DEFAULT_INTERVAL_S: CheckInterval = 60;
const INTERVAL_KEY = 'capygit.verificarRemoto';
/**
 * Ao voltar para a janela ou trocar de aba, verifica sempre; só ignora repetições muito
 * próximas (restaurar a janela dispara foco e visibilidade juntos).
 */
export const MIN_CHECK_AGE_MS = 10_000;
const CLOCK_TICK_MS = 1_000;
const MAX_NAMES_IN_NOTICE = 3;

interface Snapshot {
  /** Status já carregado: sem ele (aba recém-aberta) não há com o que comparar. */
  readonly loaded: boolean;
  readonly behind: number;
  readonly branch: string | null;
  readonly remoteBranches: ReadonlySet<string>;
}

/**
 * Mantém o repositório da aba ativa em dia com o remoto: faz fetch em segundo plano ao abrir
 * a aba, ao voltar para a janela (inclusive saindo do minimizado) e no intervalo escolhido
 * enquanto a janela está visível. Avisa
 * quando aparecem commits para baixar ou branches novas. Nunca pergunta credenciais sozinho.
 */
@Injectable({ providedIn: 'root' })
export class RemoteWatch {
  private readonly api = inject(CAPYGIT_API);
  private readonly store = inject(RepositoryStore);
  private readonly actions = inject(GitActions);
  private readonly notifications = inject(NotificationsStore);

  private readonly lastChecks = signal<ReadonlyMap<string, number>>(new Map());
  private readonly errors = signal<ReadonlyMap<string, string>>(new Map());
  /** Relógio para o "verificado há X s" andar sozinho. */
  private readonly now = signal(Date.now());

  /** Segundos entre verificações com a janela visível; 0 desliga. */
  readonly intervalS = signal<CheckInterval>(loadInterval());
  readonly nextCheckIn = computed(() => {
    const at = this.lastCheckedAt();
    const interval = this.intervalS();
    if (at === null || !interval) return null;
    return Math.max(0, Math.ceil((at + interval * 1000 - this.now()) / 1000));
  });

  readonly checking = signal(false);
  readonly hasRemote = computed(() => (this.store.refs()?.remotes.length ?? 0) > 0);
  readonly lastCheckedAt = computed(() => {
    const id = this.store.repo()?.id;
    return id ? (this.lastChecks().get(id) ?? null) : null;
  });
  readonly error = computed(() => {
    const id = this.store.repo()?.id;
    return id ? (this.errors().get(id) ?? null) : null;
  });
  readonly label = computed(() => {
    if (this.checking()) return 'Verificando o remoto…';
    if (this.error()) return 'Não foi possível verificar o remoto';
    const at = this.lastCheckedAt();
    return at === null ? 'Remoto não verificado' : `Verificado ${elapsed(this.now() - at)}`;
  });

  constructor() {
    effect(() => {
      if (this.store.repo()?.id) untracked(() => void this.checkIfStale());
    });
    const onFocus = () => void this.checkIfStale();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void this.checkIfStale();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    const tick = setInterval(() => {
      this.now.set(Date.now());
      const interval = this.intervalS();
      if (interval && document.visibilityState === 'visible')
        void this.checkIfStale(interval * 1000);
    }, CLOCK_TICK_MS);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(tick);
    });
  }

  setInterval(seconds: CheckInterval): void {
    this.intervalS.set(seconds);
    preferences.set(INTERVAL_KEY, String(seconds));
  }

  /** Botão: busca agora, com progresso, e pode pedir credenciais. */
  async checkNow(): Promise<void> {
    const repo = this.store.repo();
    if (!repo || this.checking() || this.actions.isBusy()) return;
    const before = this.snapshot();
    this.checking.set(true);
    try {
      if (!(await this.actions.fetch())) return;
      this.record(repo.id, null);
    } finally {
      this.checking.set(false);
    }
    if (this.store.repo()?.id === repo.id) this.announce(before, this.snapshot());
  }

  /** Verificação automática: silenciosa e só se a última for mais antiga que `minAge`. */
  async checkIfStale(minAge = MIN_CHECK_AGE_MS): Promise<void> {
    const repo = this.store.repo();
    if (!repo || this.checking() || this.actions.isBusy()) return;
    if (this.store.refs() && !this.hasRemote()) return;
    const last = this.lastChecks().get(repo.id);
    // Uma pequena folga para o intervalo periódico não perder a vez por milissegundos.
    if (last !== undefined && Date.now() - last < minAge) return;

    const before = this.snapshot();
    this.checking.set(true);
    let failure: string | null = null;
    try {
      await this.api.invoke('git:fetchBackground', { repoId: repo.id });
    } catch (error) {
      failure = errorMessage(error);
    } finally {
      this.checking.set(false);
      this.record(repo.id, failure);
    }
    if (failure || this.store.repo()?.id !== repo.id) return;
    await this.store.refresh();
    this.announce(before, this.snapshot());
  }

  private record(repoId: string, failure: string | null): void {
    this.lastChecks.update((map) => new Map(map).set(repoId, Date.now()));
    this.errors.update((map) => {
      const next = new Map(map);
      if (failure) next.set(repoId, failure);
      else next.delete(repoId);
      return next;
    });
  }

  private snapshot(): Snapshot {
    return {
      loaded: this.store.status() !== null && !this.store.loading(),
      behind: this.store.status()?.behind ?? 0,
      branch: this.store.repo()?.currentBranch ?? null,
      remoteBranches: new Set(this.store.remoteBranches().map((branch) => branch.name)),
    };
  }

  private announce(before: Snapshot, after: Snapshot): void {
    if (!before.loaded) return;
    if (after.branch && after.branch === before.branch && after.behind > before.behind) {
      const count = after.behind;
      this.notifications.show(
        'info',
        `${count} ${count === 1 ? 'commit novo' : 'commits novos'} para baixar em ${after.branch}`,
      );
    }
    // Sem branches remotas antes, é o primeiro carregamento: não há o que comparar.
    if (!before.remoteBranches.size) return;
    const added = [...after.remoteBranches].filter((name) => !before.remoteBranches.has(name));
    if (!added.length) return;
    const names =
      added.length > MAX_NAMES_IN_NOTICE
        ? `${added.slice(0, MAX_NAMES_IN_NOTICE).join(', ')} e mais ${added.length - MAX_NAMES_IN_NOTICE}`
        : added.join(', ');
    this.notifications.show(
      'info',
      `${added.length === 1 ? 'Branch nova' : 'Branches novas'} no remoto: ${names}`,
    );
  }
}

export function elapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 5) return 'agora';
  if (seconds < 60) return `há ${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  return `há ${Math.floor(minutes / 60)} h`;
}

export function intervalLabel(seconds: CheckInterval): string {
  if (!seconds) return 'Desligada';
  return seconds < 60 ? `A cada ${seconds} s` : `A cada ${seconds / 60} min`;
}

function loadInterval(): CheckInterval {
  const saved = Number(preferences.get(INTERVAL_KEY));
  return preferences.get(INTERVAL_KEY) !== null &&
    (CHECK_INTERVALS_S as readonly number[]).includes(saved)
    ? (saved as CheckInterval)
    : DEFAULT_INTERVAL_S;
}
