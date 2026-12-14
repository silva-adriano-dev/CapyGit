import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import type { JenkinsBuild, JenkinsJob } from '../../../../shared/types';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import { errorMessage } from '../../core/api/capygit-api';
import { relativeDate } from '../../shared/format/format';
import { DialogService } from '../../shared/dialog/dialog.service';
import { Icon } from '../../shared/icon/icon';
import { JENKINS_REFRESH_MS, JenkinsGroup, JenkinsStore } from './jenkins.store';

type BuildState = 'running' | 'success' | 'failure' | 'unstable' | 'aborted' | 'none';

const STATE_LABEL: Readonly<Record<BuildState, string>> = {
  running: 'Rodando',
  success: 'Sucesso',
  failure: 'Falhou',
  unstable: 'Instável',
  aborted: 'Abortado',
  none: 'Sem build',
};

export function buildState(build: JenkinsBuild | null): BuildState {
  if (!build) return 'none';
  if (build.building) return 'running';
  switch (build.result) {
    case 'SUCCESS':
      return 'success';
    case 'FAILURE':
      return 'failure';
    case 'UNSTABLE':
      return 'unstable';
    default:
      return 'aborted';
  }
}

/** `83_000` → `1 min 23 s`. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours) return `${hours} h ${minutes} min`;
  if (minutes) return `${minutes} min ${seconds} s`;
  return `${seconds} s`;
}

/** Aba "Jenkins · branch": o último build de cada job da branch, atualizado a cada 10 s. */
@Component({
  selector: 'app-jenkins-view',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './jenkins-view.scss',
  template: `
    <div class="jenkins__bar">
      <span class="jenkins__checked">
        @if (jenkins.loading() && !jenkins.checkedAt()) {
          Consultando o Jenkins…
        } @else if (jenkins.checkedAt(); as checked) {
          Verificado {{ ago(checked) }} · atualiza a cada {{ refreshSeconds }} s
        }
      </span>
      <button
        type="button"
        class="jenkins__action"
        title="Atualizar agora"
        [disabled]="jenkins.loading()"
        (click)="jenkins.refresh()"
      >
        <app-icon name="refresh" [size]="12" [class.jenkins__spin]="jenkins.loading()" />
        Atualizar
      </button>
      <button
        type="button"
        class="jenkins__action"
        title="Ligar à mão um job do Jenkins a uma branch"
        [disabled]="!configured()"
        (click)="addJob()"
      >
        <app-icon name="plus" [size]="12" /> Adicionar job
      </button>
      <button
        type="button"
        class="jenkins__action"
        title="Salvar num arquivo os jobs de todos os repositórios"
        (click)="exportAll()"
      >
        <app-icon name="download" [size]="12" /> Exportar
      </button>
      <button type="button" class="jenkins__action" (click)="configure()">
        <app-icon name="settings" [size]="12" /> Configurar
      </button>
    </div>

    @if (jenkins.unreachable(); as message) {
      <p class="jenkins__warning" role="status">
        <app-icon name="warning" [size]="13" /> {{ message }}
        @if (group()) {
          <span class="jenkins__stale">Mostrando o último resultado obtido.</span>
        }
      </p>
    }

    @if (group(); as group) {
      <ul class="jenkins__list">
        @for (job of group.jobs; track job.url) {
          @let build = job.lastBuild;
          @let state = stateOf(job);
          <li class="jenkins__job" [attr.data-state]="state">
            <span class="jenkins__status" [title]="label(state)">
              @switch (state) {
                @case ('running') {
                  <span class="jenkins__pulse"></span>
                }
                @case ('success') {
                  <app-icon name="check" [size]="13" [strokeWidth]="3" />
                }
                @case ('failure') {
                  <app-icon name="close" [size]="13" [strokeWidth]="3" />
                }
                @case ('unstable') {
                  <app-icon name="warning" [size]="13" />
                }
                @default {
                  <app-icon name="minus" [size]="13" />
                }
              }
            </span>
            <span class="jenkins__name" [title]="job.name">
              <span class="jenkins__ellipsis">{{ job.name }}</span>
              @if (job.origin === 'manual') {
                <span class="jenkins__tag" title="Adicionado manualmente">manual</span>
              }
            </span>
            <span class="jenkins__number">{{ build ? '#' + build.number : '' }}</span>
            @if (job.missing) {
              <span class="jenkins__detail jenkins__detail--missing">
                Não encontrado no Jenkins (renomeado ou apagado?)
              </span>
            } @else if (build) {
              <span class="jenkins__detail">
                @if (state === 'running') {
                  <span class="jenkins__state">Rodando</span>
                  @if (build.stage) {
                    · etapa <strong>{{ build.stage.name }}</strong>
                  }
                  · {{ duration(now() - build.timestamp) }}
                  @if (build.estimatedDuration > 0) {
                    de ~{{ duration(build.estimatedDuration) }}
                  }
                } @else {
                  <span class="jenkins__state">{{ label(state) }}</span>
                  @if (build.stage && state !== 'success') {
                    em <strong>{{ build.stage.name }}</strong>
                  }
                  · {{ ago(build.timestamp + build.duration) }} · levou
                  {{ duration(build.duration) }}
                }
              </span>
              @if (state === 'running' && build.estimatedDuration > 0) {
                <span class="jenkins__progress" aria-hidden="true">
                  <span [style.width.%]="progress(build)"></span>
                </span>
              }
            } @else {
              <span class="jenkins__detail">Nenhum build ainda</span>
            }
            <span class="jenkins__actions">
              @if (job.origin === 'manual') {
                <button
                  type="button"
                  class="jenkins__icon-button"
                  title="Tirar este job da lista"
                  (click)="remove(job)"
                >
                  <app-icon name="trash" [size]="12" />
                </button>
              }
              <button
                type="button"
                class="jenkins__icon-button"
                [title]="build ? 'Abrir o build no Jenkins' : 'Abrir o job no Jenkins'"
                [disabled]="job.missing"
                (click)="open(build?.url ?? job.url)"
              >
                <app-icon name="external" [size]="12" />
              </button>
            </span>
          </li>
        }
      </ul>
    } @else {
      <div class="jenkins__empty">
        @switch (emptyReason()) {
          @case ('unconfigured') {
            <p>Conecte o CapyGit ao Jenkins para ver os builds dos jobs deste repositório.</p>
            <button type="button" class="button button--primary" (click)="configure()">
              Configurar Jenkins
            </button>
          }
          @case ('no-jobs') {
            <p>
              Nenhum job do Jenkins usa o remoto deste repositório. Se algum job é dele, adicione
              manualmente.
            </p>
            <button type="button" class="button button--primary" (click)="addJob()">
              Adicionar job
            </button>
          }
          @case ('loading') {
            <p>Consultando o Jenkins…</p>
          }
        }
      </div>
    }
  `,
})
export class JenkinsView {
  /** Grupo da branch desta aba; `null` na aba genérica (sem configuração ou sem jobs). */
  readonly group = input<JenkinsGroup | null>(null);

  protected readonly jenkins = inject(JenkinsStore);
  private readonly dialogs = inject(DialogService);
  private readonly notifications = inject(NotificationsStore);

  protected readonly refreshSeconds = JENKINS_REFRESH_MS / 1000;
  /** Relógio da tela: o tempo dos builds em andamento anda a cada segundo. */
  protected readonly now = signal(Date.now());

  protected readonly emptyReason = computed(() => {
    const status = this.jenkins.status();
    if (status?.kind === 'unconfigured') return 'unconfigured';
    if (status?.kind === 'ok') return 'no-jobs';
    if (!status) return 'loading';
    return 'unreachable';
  });

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected stateOf(job: JenkinsJob): BuildState {
    return buildState(job.lastBuild);
  }

  protected label(state: BuildState): string {
    return STATE_LABEL[state];
  }

  protected duration(ms: number): string {
    return formatDuration(ms);
  }

  protected ago(ms: number): string {
    return relativeDate(ms / 1000, this.now());
  }

  protected progress(build: JenkinsBuild): number {
    return Math.min(100, ((this.now() - build.timestamp) / build.estimatedDuration) * 100);
  }

  protected readonly configured = computed(() => {
    const status = this.jenkins.status();
    return !!status && status.kind !== 'unconfigured';
  });

  protected configure(): void {
    void this.dialogs.jenkinsConfig();
  }

  protected addJob(): void {
    void this.dialogs.jenkinsAddJob();
  }

  protected async remove(job: JenkinsJob): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: 'Tirar o job da lista?',
      message: `O job ${job.name} deixa de aparecer neste repositório. Nada muda no Jenkins.`,
      confirmLabel: 'Tirar da lista',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await this.jenkins.removeJob(job.name);
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }

  protected async exportAll(): Promise<void> {
    try {
      const result = await this.jenkins.exportAll();
      if (!result) return;
      this.notifications.show(
        'success',
        `${result.jobs} ${result.jobs === 1 ? 'job' : 'jobs'} de ${result.repositories} ` +
          `${result.repositories === 1 ? 'repositório exportado' : 'repositórios exportados'} ` +
          `para ${result.path}`,
      );
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }

  protected async open(url: string): Promise<void> {
    try {
      await this.jenkins.open(url);
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }
}
