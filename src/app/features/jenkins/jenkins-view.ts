import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import type { JenkinsBuild, JenkinsJob, JenkinsStageDetail } from '../../../../shared/types';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import { errorMessage } from '../../core/api/capygit-api';
import { relativeDate } from '../../shared/format/format';
import { DialogService } from '../../shared/dialog/dialog.service';
import { Icon } from '../../shared/icon/icon';
import { BuildState, buildState, formatDuration, STATE_LABEL } from './jenkins-format';
import { JenkinsStages } from './jenkins-stages';
import { removeJenkinsJob } from './jenkins-remove';
import { JENKINS_REFRESH_MS, JenkinsGroup, JenkinsStore } from './jenkins.store';

const NAME_WIDTH_KEY = 'capygit.jenkins.larguraNome';
const NAME_WIDTH_DEFAULT = 260;
const NAME_WIDTH_MIN = 120;
const NAME_WIDTH_MAX = 900;

function loadNameWidth(): number {
  const saved = Number(localStorage.getItem(NAME_WIDTH_KEY));
  return Number.isFinite(saved) && saved >= NAME_WIDTH_MIN
    ? Math.min(saved, NAME_WIDTH_MAX)
    : NAME_WIDTH_DEFAULT;
}

/**
 * Aba "Jenkins · branch": o último build de cada job da branch, atualizado a cada 10 s.
 * Clicar numa linha mostra todas as etapas do build; a coluna do nome se arrasta para alargar.
 */
@Component({
  selector: 'app-jenkins-view',
  imports: [Icon, JenkinsStages],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './jenkins-view.scss',
  host: {
    '[style.--name-width.px]': 'nameWidth()',
    '[class.jenkins--resizing]': 'resizing()',
  },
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
        title="Escolher quais jobs aparecem e ver os últimos builds com a linha do tempo"
        [disabled]="!jenkins.allJobs().length"
        (click)="manage()"
      >
        <app-icon name="layers" [size]="12" /> Gerenciar jobs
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
      <button
        type="button"
        class="jenkins__action"
        title="Ler um arquivo exportado e aplicar os jobs nos repositórios deste computador"
        (click)="importAll()"
      >
        <app-icon name="folder-open" [size]="12" /> Importar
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
      <div class="jenkins__head">
        <span></span>
        <span class="jenkins__head-name">
          Job
          <span
            class="jenkins__resizer"
            role="separator"
            aria-orientation="vertical"
            title="Arraste para alargar a coluna · duplo clique volta ao padrão"
            (pointerdown)="startResize($event)"
            (dblclick)="resetWidth()"
          ></span>
        </span>
        <span>Build</span>
        <span>Situação</span>
        <span></span>
      </div>
      <ul class="jenkins__list">
        @for (job of group.jobs; track job.url) {
          @let build = job.lastBuild;
          @let state = stateOf(job);
          @let expanded = isExpanded(job);
          <li class="jenkins__item" [class.jenkins__item--open]="expanded">
            <div
              class="jenkins__job"
              [attr.data-state]="state"
              role="button"
              tabindex="0"
              [attr.aria-expanded]="expanded"
              (click)="toggle(job)"
              (keydown.enter)="toggle(job)"
              (keydown.space)="$event.preventDefault(); toggle(job)"
            >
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
                <app-icon
                  class="jenkins__chevron"
                  [name]="expanded ? 'chevron-down' : 'chevron-right'"
                  [size]="11"
                />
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
                @if (build) {
                  <button
                    type="button"
                    class="jenkins__icon-button"
                    title="Ver o console do build"
                    (click)="$event.stopPropagation(); viewLog(job)"
                  >
                    <app-icon name="terminal" [size]="12" />
                  </button>
                }
                <button
                  type="button"
                  class="jenkins__icon-button"
                  title="Excluir este job da lista"
                  (click)="$event.stopPropagation(); remove(job)"
                >
                  <app-icon name="trash" [size]="12" />
                </button>
                <button
                  type="button"
                  class="jenkins__icon-button"
                  [title]="build ? 'Abrir o build no Jenkins' : 'Abrir o job no Jenkins'"
                  [disabled]="job.missing"
                  (click)="$event.stopPropagation(); open(build?.url ?? job.url)"
                >
                  <app-icon name="external" [size]="12" />
                </button>
              </span>
            </div>
            @if (expanded) {
              <div class="jenkins__expanded">
                <p class="jenkins__fullname">
                  <span class="jenkins__fullname-label">Job</span>
                  <span class="jenkins__fullname-value">{{ job.name }}</span>
                  <span class="jenkins__fullname-label">Branch</span>
                  <span class="jenkins__fullname-value">{{ job.branch ?? '—' }}</span>
                </p>
                @if (build) {
                  <app-jenkins-stages
                    [stages]="build.stages"
                    [now]="now()"
                    (viewLog)="viewLog(job, $event)"
                  />
                }
              </div>
            }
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
              Nenhum job do Jenkins aparece para este repositório. Adicione manualmente ou, se
              escondeu algum, mostre de novo em Gerenciar jobs.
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
  protected readonly nameWidth = signal(loadNameWidth());
  protected readonly resizing = signal(false);
  /** Jobs abertos, pelo endereço: continuam abertos entre as atualizações. */
  private readonly openJobs = signal<ReadonlySet<string>>(new Set());

  protected readonly emptyReason = computed(() => {
    const status = this.jenkins.status();
    if (status?.kind === 'unconfigured') return 'unconfigured';
    if (status?.kind === 'ok') return 'no-jobs';
    if (!status) return 'loading';
    return 'unreachable';
  });

  protected readonly configured = computed(() => {
    const status = this.jenkins.status();
    return !!status && status.kind !== 'unconfigured';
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

  protected isExpanded(job: JenkinsJob): boolean {
    return this.openJobs().has(job.url);
  }

  protected toggle(job: JenkinsJob): void {
    this.openJobs.update((open) => {
      const next = new Set(open);
      if (!next.delete(job.url)) next.add(job.url);
      return next;
    });
  }

  /** Arrastar a divisória do título "Job" muda a largura da coluna do nome. */
  protected startResize(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.target as HTMLElement;
    const startX = event.clientX;
    const startWidth = this.nameWidth();
    handle.setPointerCapture(event.pointerId);
    this.resizing.set(true);
    const move = (moveEvent: PointerEvent) =>
      this.nameWidth.set(
        Math.round(
          Math.min(
            NAME_WIDTH_MAX,
            Math.max(NAME_WIDTH_MIN, startWidth + moveEvent.clientX - startX),
          ),
        ),
      );
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      this.resizing.set(false);
      localStorage.setItem(NAME_WIDTH_KEY, String(this.nameWidth()));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  }

  protected resetWidth(): void {
    this.nameWidth.set(NAME_WIDTH_DEFAULT);
    localStorage.removeItem(NAME_WIDTH_KEY);
  }

  protected viewLog(job: JenkinsJob, stage?: JenkinsStageDetail): void {
    const build = job.lastBuild;
    if (!build) return;
    void this.dialogs.jenkinsLog({
      title: `${job.name} #${build.number}${stage ? ` · etapa ${stage.name}` : ''}`,
      buildUrl: build.url,
      stage: stage?.name,
    });
  }

  protected manage(): void {
    void this.dialogs.jenkinsManage();
  }

  protected configure(): void {
    void this.dialogs.jenkinsConfig();
  }

  protected addJob(): void {
    void this.dialogs.jenkinsAddJob();
  }

  protected remove(job: JenkinsJob): Promise<void> {
    return removeJenkinsJob(job, this.dialogs, this.jenkins, this.notifications);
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

  protected async importAll(): Promise<void> {
    try {
      const result = await this.jenkins.importAll();
      if (!result) return;
      const missing = result.notFound.length
        ? ` Não encontrados neste computador: ${result.notFound.join(', ')}.`
        : '';
      this.notifications.show(
        result.repositories ? 'success' : 'info',
        `${result.items} ${result.items === 1 ? 'job importado' : 'jobs importados'} em ` +
          `${result.repositories} ${result.repositories === 1 ? 'repositório' : 'repositórios'}.${missing}`,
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
