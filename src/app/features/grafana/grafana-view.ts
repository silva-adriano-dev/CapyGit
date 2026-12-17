import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import type {
  GrafanaLogLine,
  GrafanaPending,
  GrafanaQuery,
  GrafanaService,
} from '../../../../shared/types';
import { errorMessage } from '../../core/api/capygit-api';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import { DialogService } from '../../shared/dialog/dialog.service';
import { Icon } from '../../shared/icon/icon';
import { ProjectsTransfer } from '../../core/state/projects-transfer';
import { GrafanaStore } from './grafana.store';
import { preferences } from '../../core/preferences/preferences';

/** Períodos oferecidos, em minutos. */
const PERIODS = [
  { minutes: 5, label: '5 min' },
  { minutes: 15, label: '15 min' },
  { minutes: 60, label: '1 h' },
  { minutes: 360, label: '6 h' },
  { minutes: 1440, label: '24 h' },
  { minutes: 10080, label: '7 dias' },
] as const;
const PAGE = 500;
/** Intervalos do "Ao vivo", em segundos. */
const LIVE_SECONDS = [5, 10, 15, 30] as const;
const LIVE_KEY = 'capygit.grafana.aoVivo';
/** Valor do período que abre os campos "de" e "até". */
const CUSTOM = 0;
/** Máximo de linhas na tela: o "ao vivo" descarta as mais antigas além disso. */
const MAX_KEPT = 5000;
const PERIOD_KEY = 'capygit.grafana.periodo';

const LEVEL_LABEL: Readonly<Record<GrafanaLogLine['level'], string>> = {
  error: 'erro',
  warn: 'aviso',
  info: 'info',
  debug: 'debug',
  unknown: '—',
};

/** `2025-03-04T09:05` no fuso local, como o campo `datetime-local` usa. */
function localInput(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

function readLiveSeconds(): number {
  const saved = Number(preferences.get(LIVE_KEY));
  return (LIVE_SECONDS as readonly number[]).includes(saved) ? saved : LIVE_SECONDS[0];
}

function lineKey(line: GrafanaLogLine): string {
  return `${line.ts}|${line.line.length}|${line.line.slice(0, 120)}`;
}

/**
 * Aba "Grafana · branch": os logs (Loki) do serviço escolhido, do mais novo para o mais
 * antigo, com busca, filtro de nível, período e "ao vivo".
 */
@Component({
  selector: 'app-grafana-view',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './grafana-view.scss',
  template: `
    <div class="grafana__bar">
      @if (services().length) {
        <label class="grafana__service" title="Serviço cujos logs aparecem">
          <app-icon name="logs" [size]="12" />
          <select
            [value]="service()?.name ?? ''"
            (change)="selectService($any($event.target).value)"
          >
            @for (item of services(); track item.name) {
              <option [value]="item.name" [selected]="item.name === service()?.name">
                {{ item.name }}
              </option>
            }
          </select>
        </label>
        <button
          type="button"
          class="grafana__action"
          title="Trocar o serviço desta lista por outro do Loki"
          [disabled]="!service()"
          (click)="change()"
        >
          <app-icon name="pencil" [size]="12" />
        </button>
        <button
          type="button"
          class="grafana__action"
          title="Tirar este serviço da lista"
          [disabled]="!service()"
          (click)="remove()"
        >
          <app-icon name="trash" [size]="12" />
        </button>
      }
      <button
        type="button"
        class="grafana__action"
        title="Adicionar outro serviço do Loki a esta aba"
        [disabled]="!configured()"
        (click)="add()"
      >
        <app-icon name="plus" [size]="12" /> Serviço
      </button>
      <span class="grafana__spacer"></span>
      @if (service()) {
        <span class="grafana__search">
          <app-icon name="search" [size]="12" />
          <input
            placeholder="Buscar no log…"
            [value]="search()"
            (input)="typeSearch($any($event.target).value)"
            (keydown.escape)="typeSearch('')"
          />
        </span>
        <select
          class="grafana__select"
          title="Mostrar só erros ou avisos (busca no texto da linha)"
          [value]="level() ?? ''"
          (change)="setLevel($any($event.target).value)"
        >
          <option value="" [selected]="!level()">Todos os níveis</option>
          <option value="error" [selected]="level() === 'error'">Só erros</option>
          <option value="warn" [selected]="level() === 'warn'">Só avisos</option>
        </select>
        <select
          class="grafana__select"
          title="Período: os últimos minutos ou horas, ou um intervalo de datas"
          [value]="period()"
          (change)="setPeriod(+$any($event.target).value)"
        >
          @for (item of periods; track item.minutes) {
            <option [value]="item.minutes" [selected]="item.minutes === period()">
              Últimos {{ item.label }}
            </option>
          }
          <option [value]="custom" [selected]="period() === custom">Intervalo de datas…</option>
        </select>
        @if (period() === custom) {
          <span class="grafana__range" [class.grafana__range--invalid]="!!rangeError()">
            <input
              type="datetime-local"
              aria-label="De"
              title="De"
              [value]="from()"
              (change)="setFrom($any($event.target).value)"
            />
            <span>até</span>
            <input
              type="datetime-local"
              aria-label="Até"
              title="Até"
              [value]="to()"
              (change)="setTo($any($event.target).value)"
            />
          </span>
        }
        <button
          type="button"
          class="grafana__action"
          [class.grafana__action--on]="live()"
          [attr.aria-pressed]="live()"
          [disabled]="period() === custom"
          [title]="
            period() === custom
              ? 'O Ao vivo só funciona com Últimos… (o intervalo de datas é fixo)'
              : 'Buscar linhas novas a cada ' + liveSeconds() + ' s'
          "
          (click)="toggleLive()"
        >
          <span class="grafana__live-dot"></span> Ao vivo
        </button>
        <select
          class="grafana__select"
          title="De quanto em quanto tempo o Ao vivo busca linhas novas"
          [value]="liveSeconds()"
          [disabled]="period() === custom"
          (change)="setLiveSeconds(+$any($event.target).value)"
        >
          @for (seconds of liveOptions; track seconds) {
            <option [value]="seconds" [selected]="seconds === liveSeconds()">
              {{ seconds }} s
            </option>
          }
        </select>
        <button
          type="button"
          class="grafana__action"
          title="Buscar de novo"
          [disabled]="loading()"
          (click)="reload()"
        >
          <app-icon name="refresh" [size]="12" [class.grafana__spin]="loading()" />
        </button>
        <button
          type="button"
          class="grafana__action"
          title="Abrir esta consulta no Explore do Grafana, no navegador"
          (click)="openInGrafana()"
        >
          <app-icon name="external" [size]="12" />
        </button>
      }
      <button
        type="button"
        class="grafana__action"
        title="Salvar num arquivo a lista de repositórios com os jobs do Jenkins e os serviços do Grafana de cada um (sem senhas)"
        (click)="transfer.exportAll()"
      >
        <app-icon name="download" [size]="12" /> Exportar
      </button>
      <button
        type="button"
        class="grafana__action"
        title="Ler um arquivo exportado e aplicar nos repositórios deste computador (Jenkins, Grafana e a lista de repositórios)"
        (click)="transfer.importAll()"
      >
        <app-icon name="folder-open" [size]="12" /> Importar
      </button>
      <button type="button" class="grafana__action" (click)="configure()">
        <app-icon name="settings" [size]="12" /> Configurar
      </button>
    </div>

    @if (unreachable(); as message) {
      <p class="grafana__warning" role="status">
        <app-icon name="warning" [size]="13" /> {{ message }}
      </p>
    }

    @for (item of pending(); track item.jenkinsJob) {
      <p class="grafana__pending" role="status">
        <app-icon name="search" [size]="13" />
        <span>
          Não achei sozinho no Loki o serviço do job <strong>{{ item.jenkinsJob }}</strong>.
        </span>
        <button type="button" class="button button--small" (click)="choosePending(item)">
          Escolher
        </button>
      </p>
    }

    @if (service(); as current) {
      @if (period() === custom && rangeError(); as message) {
        <p class="grafana__warning" role="alert">
          <app-icon name="warning" [size]="13" /> {{ message }}
        </p>
      }
      @if (error(); as message) {
        <p class="grafana__warning" role="alert">
          <app-icon name="warning" [size]="13" /> {{ message }}
        </p>
      }
      <ul class="grafana__list" aria-label="Linhas de log" aria-live="off">
        @for (line of lines(); track line.key) {
          @let expanded = open().has(line.key);
          <li
            class="grafana__line"
            [attr.data-level]="line.level"
            [class.grafana__line--open]="expanded"
          >
            <div
              class="grafana__row"
              role="button"
              tabindex="0"
              [attr.aria-expanded]="expanded"
              (click)="toggle(line.key)"
              (keydown.enter)="toggle(line.key)"
            >
              <span class="grafana__time" [title]="fullTime(line.time)">{{ time(line.time) }}</span>
              <span class="grafana__level">{{ levelLabel(line.level) }}</span>
              <span class="grafana__text">{{ line.line }}</span>
            </div>
            @if (expanded) {
              <div class="grafana__detail">
                <pre class="grafana__full">{{ line.line }}</pre>
                <div class="grafana__labels">
                  @for (entry of labelsOf(line); track entry[0]) {
                    <span class="grafana__label"
                      ><span>{{ entry[0] }}</span
                      >{{ entry[1] }}</span
                    >
                  }
                  <button
                    type="button"
                    class="grafana__action"
                    title="Copiar a linha inteira"
                    (click)="copy(line.line)"
                  >
                    <app-icon name="copy" [size]="12" /> Copiar
                  </button>
                </div>
              </div>
            }
          </li>
        } @empty {
          <li class="grafana__empty">
            @if (loading()) {
              Buscando os logs de {{ current.name }}…
            } @else if (!error()) {
              Nenhuma linha de log de {{ current.name }} neste período{{
                search() || level() ? ' com esse filtro' : ''
              }}.
            }
          </li>
        }
        @if (more() && lines().length) {
          <li class="grafana__more">
            <button
              type="button"
              class="button button--small"
              [disabled]="loading()"
              (click)="loadOlder()"
            >
              Carregar mais antigos
            </button>
          </li>
        }
      </ul>
    } @else {
      <div class="grafana__intro">
        @switch (emptyReason()) {
          @case ('unconfigured') {
            <p>
              Veja aqui os logs (Loki) dos serviços desta branch, sem abrir o navegador. Conecte o
              CapyGit ao Grafana com o seu usuário e senha.
            </p>
            <button type="button" class="button button--primary" (click)="configure()">
              Configurar Grafana
            </button>
          }
          @case ('loading') {
            <p>Procurando no Loki os serviços dos jobs do Jenkins desta branch…</p>
          }
          @default {
            <p>
              Cada job do Jenkins desta branch vira um serviço com os logs do Loki. Quando a busca
              automática não acha, escolha o serviço da lista.
            </p>
            <button
              type="button"
              class="button button--primary"
              [disabled]="!configured()"
              (click)="add()"
            >
              Escolher serviço
            </button>
          }
        }
      </div>
    }
  `,
})
export class GrafanaView {
  readonly branch = input.required<string>();

  protected readonly grafana = inject(GrafanaStore);
  private readonly dialogs = inject(DialogService);
  private readonly notifications = inject(NotificationsStore);
  protected readonly transfer = inject(ProjectsTransfer);

  protected readonly periods = PERIODS;
  protected readonly custom = CUSTOM;
  protected readonly liveOptions = LIVE_SECONDS;
  protected readonly period = signal(Number(preferences.get(PERIOD_KEY)) || 60);
  /** Campos "de" e "até" do intervalo de datas, como o `datetime-local` os mostra. */
  protected readonly from = signal(localInput(Date.now() - 3600_000));
  protected readonly to = signal(localInput(Date.now()));
  protected readonly liveSeconds = signal(readLiveSeconds());
  /** Intervalo de datas válido em uso (milissegundos), ou `null` se os campos não fecham. */
  private readonly customRange = computed(() => {
    const start = new Date(this.from()).getTime();
    const end = new Date(this.to()).getTime();
    return Number.isFinite(start) && Number.isFinite(end) && start < end ? { start, end } : null;
  });
  protected readonly rangeError = computed(() =>
    this.customRange() ? null : 'Escolha um intervalo válido: o "de" tem que vir antes do "até".',
  );
  protected readonly search = signal('');
  protected readonly level = signal<'error' | 'warn' | null>(null);
  protected readonly live = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly more = signal(false);
  protected readonly lines = signal<readonly (GrafanaLogLine & { key: string })[]>([]);
  protected readonly open = signal<ReadonlySet<string>>(new Set());
  /** Texto da busca já aplicado (o campo espera uma pausa na digitação). */
  private readonly appliedSearch = signal('');
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  /** Cada busca nova invalida as respostas das anteriores. */
  private generation = 0;

  private readonly state = computed(() => this.grafana.state(this.branch()));
  protected readonly services = computed<readonly GrafanaService[]>(() => {
    const state = this.state();
    return state && state.kind !== 'unconfigured' ? state.services : [];
  });
  protected readonly pending = computed<readonly GrafanaPending[]>(() => {
    const state = this.state();
    return state?.kind === 'ok' ? state.pending : [];
  });
  protected readonly service = computed<GrafanaService | null>(() => {
    const services = this.services();
    const chosen = this.grafana.selectedName(this.branch());
    return services.find((item) => item.name === chosen) ?? services[0] ?? null;
  });
  protected readonly unreachable = computed(() => {
    const state = this.state();
    return state?.kind === 'unreachable' ? state.message : null;
  });
  protected readonly configured = computed(() => !!this.grafana.config()?.hasPassword);
  protected readonly emptyReason = computed(() => {
    if (this.grafana.config() && !this.configured()) return 'unconfigured';
    const state = this.state();
    if (state?.kind === 'unconfigured') return 'unconfigured';
    if (!state || this.grafana.isLoading(this.branch())) return 'loading';
    return 'empty';
  });

  constructor() {
    // Abrir a aba (ou trocar de branch nela) carrega os serviços e faz a busca automática.
    effect(() => {
      const branch = this.branch();
      if (branch) untracked(() => void this.grafana.load(branch));
    });
    // Serviço, período ou filtros mudaram: busca do zero.
    effect(() => {
      const service = this.service();
      const custom = this.period() === CUSTOM;
      const range = custom ? this.customRange() : null;
      this.level();
      this.appliedSearch();
      untracked(() => {
        this.lines.set([]);
        this.open.set(new Set());
        this.more.set(false);
        this.error.set(null);
        if (service && (!custom || range)) void this.fetch('replace');
      });
    });
    // O "Ao vivo" busca no intervalo escolhido; trocar o intervalo reinicia o relógio.
    effect((onCleanup) => {
      if (!this.live()) return;
      const timer = setInterval(() => {
        if (document.visibilityState === 'visible' && !this.loading()) void this.fetch('newer');
      }, this.liveSeconds() * 1000);
      onCleanup(() => clearInterval(timer));
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.searchTimer));
  }

  private request(start: number, end: number, limit = PAGE): GrafanaQuery | null {
    const service = this.service();
    if (!service) return null;
    return {
      datasource: service.datasource,
      query: service.query,
      search: this.appliedSearch(),
      level: this.level(),
      start,
      end,
      limit,
    };
  }

  /** `replace`: período inteiro; `newer`: só o que chegou depois da linha mais nova; `older`: antes da mais antiga. */
  private async fetch(mode: 'replace' | 'newer' | 'older'): Promise<void> {
    const current = this.lines();
    const range = this.range();
    if (!range) return;
    let { start, end } = range;
    if (mode === 'newer' && current.length) start = current[0].time;
    if (mode === 'older' && current.length) end = current[current.length - 1].time;
    const request = this.request(start, end);
    if (!request) return;
    const generation = mode === 'replace' ? ++this.generation : this.generation;
    this.loading.set(true);
    try {
      const result = await this.grafana.query(request);
      if (generation !== this.generation) return;
      const incoming = result.lines.map((line) => ({ ...line, key: lineKey(line) }));
      if (mode === 'replace') {
        this.lines.set(incoming);
        this.more.set(result.more);
      } else {
        const known = new Set(current.map((line) => line.key));
        const fresh = incoming.filter((line) => !known.has(line.key));
        if (mode === 'newer') {
          if (fresh.length) this.lines.set([...fresh, ...current].slice(0, MAX_KEPT));
        } else {
          this.lines.set([...current, ...fresh]);
          this.more.set(result.more && fresh.length > 0);
        }
      }
      this.error.set(null);
    } catch (error) {
      if (generation === this.generation) this.error.set(errorMessage(error));
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }

  protected reload(): void {
    void this.fetch('replace');
  }

  protected loadOlder(): void {
    void this.fetch('older');
  }

  protected typeSearch(value: string): void {
    this.search.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.appliedSearch.set(value.trim()), 400);
  }

  protected setLevel(value: string): void {
    this.level.set(value === 'error' || value === 'warn' ? value : null);
  }

  /** Período em uso: os últimos minutos até agora, ou o intervalo de datas. */
  private range(): { start: number; end: number } | null {
    if (this.period() === CUSTOM) return this.customRange();
    const now = Date.now();
    return { start: now - this.period() * 60_000, end: now };
  }

  protected setPeriod(minutes: number): void {
    this.period.set(minutes);
    if (minutes === CUSTOM) {
      // Intervalo fixo: não há linhas novas para o "Ao vivo" buscar.
      this.live.set(false);
      return;
    }
    preferences.set(PERIOD_KEY, String(minutes));
  }

  protected setFrom(value: string): void {
    this.from.set(value);
  }

  protected setTo(value: string): void {
    this.to.set(value);
  }

  protected setLiveSeconds(seconds: number): void {
    this.liveSeconds.set(seconds);
    preferences.set(LIVE_KEY, String(seconds));
  }

  protected toggleLive(): void {
    this.live.update((live) => !live);
    if (this.live()) void this.fetch('newer');
  }

  protected selectService(name: string): void {
    this.grafana.select(this.branch(), name);
  }

  protected toggle(key: string): void {
    this.open.update((open) => {
      const next = new Set(open);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  protected time(ms: number): string {
    const date = new Date(ms);
    const today = new Date().toDateString() === date.toDateString();
    const clock = date.toLocaleTimeString('pt-BR', { hour12: false });
    const millis = String(date.getMilliseconds()).padStart(3, '0');
    return today
      ? `${clock}.${millis}`
      : `${date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${clock}`;
  }

  protected fullTime(ms: number): string {
    return new Date(ms).toLocaleString('pt-BR');
  }

  protected levelLabel(level: GrafanaLogLine['level']): string {
    return LEVEL_LABEL[level];
  }

  protected labelsOf(line: GrafanaLogLine): [string, string][] {
    return Object.entries(line.labels).sort(([a], [b]) => a.localeCompare(b));
  }

  protected async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.notifications.show('success', 'Linha copiada');
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }

  protected configure(): void {
    void this.dialogs.grafanaConfig();
  }

  protected add(): void {
    void this.dialogs.grafanaService({ branch: this.branch(), jenkinsJob: null });
  }

  protected change(): void {
    const current = this.service();
    if (current)
      void this.dialogs.grafanaService({
        branch: this.branch(),
        jenkinsJob: current.jenkinsJob,
        current,
      });
  }

  protected choosePending(pending: GrafanaPending): void {
    void this.dialogs.grafanaService({
      branch: this.branch(),
      jenkinsJob: pending.jenkinsJob,
      pending,
    });
  }

  protected async remove(): Promise<void> {
    const current = this.service();
    if (!current) return;
    const confirmed = await this.dialogs.confirm({
      title: `Tirar ${current.name} da lista?`,
      message: current.jenkinsJob
        ? `Os logs deixam de aparecer nesta aba e a busca automática não traz este serviço de volta para o job ${current.jenkinsJob}. Para tê-lo de novo, use "+ Serviço".`
        : 'Os logs deixam de aparecer nesta aba. Para tê-lo de novo, use "+ Serviço".',
      confirmLabel: 'Tirar da lista',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await this.grafana.removeService(this.branch(), current.name);
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }

  protected async openInGrafana(): Promise<void> {
    const range = this.range();
    const request = range ? this.request(range.start, range.end) : null;
    if (!request) return;
    try {
      await this.grafana.open(request);
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }
}
