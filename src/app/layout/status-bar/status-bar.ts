import { Component, computed, inject } from '@angular/core';
import { AppInfoStore, GitAvailability } from '../../core/app-info/app-info.store';
import { ProgressStore } from '../../core/progress/progress.store';
import { GitActions } from '../../core/state/git-actions';
import { RepositoryStore } from '../../core/state/repository.store';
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
    @if (appInfo.info(); as info) {
      <span class="status-bar__item">
        <app-icon name="layers" [size]="12" />
        {{ info.name }} {{ info.version }}
      </span>
    }
  `,
})
export class StatusBar {
  protected readonly appInfo = inject(AppInfoStore);
  protected readonly store = inject(RepositoryStore);
  private readonly progress = inject(ProgressStore);
  private readonly actions = inject(GitActions);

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
