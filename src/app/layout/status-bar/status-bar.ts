import { Component, computed, inject } from '@angular/core';
import { AppInfoStore, GitAvailability } from '../../core/app-info/app-info.store';
import { ProgressStore } from '../../core/progress/progress.store';
import { GitActions } from '../../core/state/git-actions';
import { CHECK_INTERVALS_S, intervalLabel, RemoteWatch } from '../../core/state/remote-watch';
import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { RepositoryStore } from '../../core/state/repository.store';
import { UpdateStore } from '../../core/update/update.store';
import { Icon } from '../../shared/icon/icon';
import type { AppVariant } from '../../../../shared/types';
import { errorMessage } from '../../core/api/capygit-api';
import { NotificationsStore } from '../../core/notifications/notifications.store';

const GIT_STATUS_LABEL: Readonly<Record<GitAvailability, string>> = {
  checking: 'Procurando o Git…',
  ok: 'Git',
  outdated: 'Git desatualizado',
  missing: 'Git não encontrado',
  'not-applicable': 'Modo navegador (sem Electron)',
};

@Component({
  selector: 'app-status-bar',
  imports: [Icon, CdkMenu, CdkMenuItem, CdkMenuTrigger],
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
    @if (store.repo() && remote.hasRemote()) {
      <span class="status-bar__remote">
        <button
          type="button"
          class="status-bar__update"
          [class.status-bar__update--warning]="remote.error()"
          [title]="remoteTitle()"
          [disabled]="remote.checking() || actions.isBusy()"
          (click)="remote.checkNow()"
        >
          @if (remote.checking()) {
            <span class="status-bar__spinner"></span>
          } @else {
            <app-icon [name]="remote.error() ? 'warning' : 'refresh'" [size]="12" />
          }
          {{ remote.label() }}
        </button>
        <button
          type="button"
          class="status-bar__update status-bar__more"
          title="Frequência da verificação automática"
          aria-label="Frequência da verificação automática"
          [cdkMenuTriggerFor]="intervalMenu"
          [cdkMenuPosition]="menuAbove"
        >
          <app-icon name="chevron-up" [size]="12" />
        </button>
      </span>
    }
    <ng-template #intervalMenu>
      <div class="menu" cdkMenu>
        <button
          class="menu__item"
          cdkMenuItem
          [disabled]="remote.checking() || actions.isBusy()"
          (cdkMenuItemTriggered)="remote.checkNow()"
        >
          <app-icon name="refresh" [size]="14" /> Verificar agora
        </button>
        <div class="menu__separator"></div>
        <span class="eyebrow menu__label">Verificação automática</span>
        @for (seconds of intervals; track seconds) {
          <button
            class="menu__item"
            cdkMenuItem
            (cdkMenuItemTriggered)="remote.setInterval(seconds)"
          >
            <app-icon
              name="check"
              [size]="14"
              [style.visibility]="remote.intervalS() === seconds ? 'visible' : 'hidden'"
            />
            {{ intervalLabel(seconds) }}
          </button>
        }
      </div>
    </ng-template>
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
    @if (appInfo.info()?.alternate; as alternate) {
      <button
        type="button"
        class="status-bar__update"
        [title]="
          'Abre o ' +
          alternate.name +
          ' e fecha este. Ele passa a ser a versão padrão: os atalhos abrem ele até você trocar de novo pelo mesmo botão.'
        "
        (click)="switchVersion()"
      >
        <app-icon name="refresh" [size]="12" /> Usar a versão {{ variantLabel[alternate.variant] }}
      </button>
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
  private readonly notifications = inject(NotificationsStore);
  protected readonly variantLabel: Readonly<Record<AppVariant, string>> = {
    rust: 'Rust',
    electron: 'Electron',
  };
  protected readonly store = inject(RepositoryStore);
  private readonly progress = inject(ProgressStore);
  protected readonly actions = inject(GitActions);
  protected readonly remote = inject(RemoteWatch);
  protected readonly intervals = CHECK_INTERVALS_S;
  protected readonly intervalLabel = intervalLabel;
  protected readonly menuAbove = [
    { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
  ] as const;
  protected readonly remoteTitle = computed(() => {
    const error = this.remote.error();
    const next = this.remote.nextCheckIn();
    const interval = this.remote.intervalS();
    const how =
      'O CapyGit busca novidades do remoto ao abrir a aba, ao voltar para a janela' +
      (interval ? ` e ${intervalLabel(interval).toLowerCase()} com a janela aberta.` : '.') +
      (next !== null ? ` Próxima verificação em ${next} s.` : '');
    return error
      ? `A verificação automática falhou: ${error}\nClique para tentar de novo (pode pedir usuário e senha).`
      : `${how}\nClique para verificar agora.`;
  });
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

  protected async switchVersion(): Promise<void> {
    try {
      await this.appInfo.switchVersion();
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }
}
