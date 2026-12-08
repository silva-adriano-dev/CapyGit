import { Component, computed, inject } from '@angular/core';
import { AppInfoStore, GitAvailability } from '../../core/app-info/app-info.store';
import { ProgressStore } from '../../core/progress/progress.store';
import { GitActions } from '../../core/state/git-actions';
import { RepositoryStore } from '../../core/state/repository.store';
import { UpdateStore } from '../../core/update/update.store';
import { Icon } from '../../shared/icon/icon';

const GIT_STATUS_LABEL: Readonly<Record<GitAvailability, string>> = {
  checking: 'Procurando o Git…',
  ok: 'Git',
  outdated: 'Git desatualizado',
  missing: 'Git não encontrado',
  'not-applicable': 'Modo navegador (sem Electron)',
};

@Component({
  selector: 'app-status-bar',
  imports: [Icon],
  host: { role: 'status' },
  styleUrl: './status-bar.scss',
  template: `
    <span class="status-bar__item">
      <span class="status-bar__dot" [class.status-bar__dot--warning]="hasWarning()"></span>
      {{ gitLabel() }}
    </span>
    @if (store.repo(); as repo) {
      <span class="status-bar__item status-bar__path" [title]="repo.path">
        <app-icon name="folder-git" [size]="12" /> {{ repo.path }}
      </span>
    }
    <span class="status-bar__spacer"></span>
    @if (activity(); as activity) {
      <span class="status-bar__item status-bar__activity">
        <span class="status-bar__spinner"></span>
        {{ activity.label }}
        @if (activity.percent !== null) {
          <span class="status-bar__bar"><span [style.width.%]="activity.percent"></span></span>
          {{ activity.percent }}%
        }
      </span>
    }
    @if (updates.ready(); as version) {
      <button
        type="button"
        class="status-bar__update status-bar__update--ready"
        title="Fecha o CapyGit, instala a versão nova e abre de novo"
        (click)="updates.install()"
      >
        <app-icon name="refresh" [size]="12" /> Reiniciar e atualizar para {{ version }}
      </button>
    } @else if (downloading(); as downloading) {
      <span class="status-bar__item">
        <app-icon name="download" [size]="12" /> Baixando {{ downloading.version }}
        <span class="status-bar__bar"><span [style.width.%]="downloading.percent"></span></span>
        {{ downloading.percent }}%
      </span>
    }
    @if (appInfo.info(); as info) {
      <button
        type="button"
        class="status-bar__update"
        [title]="updateTitle()"
        (click)="updates.check()"
      >
        <app-icon name="layers" [size]="12" />
        {{ info.name }} {{ info.version }}
        @if (updates.current()?.kind === 'checking') {
          <span class="status-bar__spinner"></span>
        }
      </button>
    }
  `,
})
export class StatusBar {
  protected readonly appInfo = inject(AppInfoStore);
  protected readonly store = inject(RepositoryStore);
  private readonly progress = inject(ProgressStore);
  private readonly actions = inject(GitActions);
  protected readonly updates = inject(UpdateStore);

  protected readonly downloading = computed(() => {
    const state = this.updates.current();
    return state?.kind === 'downloading' ? state : null;
  });
  protected readonly updateTitle = computed(() => {
    const state = this.updates.current();
    switch (state?.kind) {
      case 'unsupported':
        return state.reason;
      case 'error':
        return `Última busca falhou: ${state.message}`;
      case 'idle':
        return state.checkedAt
          ? `Atualizado (verificado às ${new Date(state.checkedAt).toLocaleTimeString()}). Clique para verificar de novo.`
          : 'Clique para procurar atualizações';
      default:
        return 'Clique para procurar atualizações';
    }
  });

  protected readonly hasWarning = computed(() =>
    ['missing', 'outdated'].includes(this.appInfo.gitAvailability()),
  );
  protected readonly gitLabel = computed(() => {
    const availability = this.appInfo.gitAvailability();
    const version = this.appInfo.info()?.git?.version;
    return availability === 'ok' || availability === 'outdated'
      ? `${GIT_STATUS_LABEL[availability]} ${version}`
      : GIT_STATUS_LABEL[availability];
  });
  /** Progresso detalhado de rede quando existe; senão, só o nome da operação em andamento. */
  protected readonly activity = computed(() => {
    const progress = this.progress.current();
    if (progress) return progress;
    const busy = this.actions.busy();
    return busy ? { label: `${busy}…`, percent: null } : null;
  });
}
