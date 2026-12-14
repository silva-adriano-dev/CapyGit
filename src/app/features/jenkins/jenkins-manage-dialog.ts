import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { DialogRef } from '@angular/cdk/dialog';
import type { JenkinsJob, JenkinsRun, JenkinsStageDetail } from '../../../../shared/types';
import { errorMessage } from '../../core/api/capygit-api';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import { relativeDate } from '../../shared/format/format';
import { DialogService } from '../../shared/dialog/dialog.service';
import { Icon } from '../../shared/icon/icon';
import {
  BuildState,
  formatDuration,
  stageDuration,
  stageState,
  STATE_LABEL,
} from './jenkins-format';
import { removeJenkinsJob } from './jenkins-remove';
import { JenkinsStore } from './jenkins.store';

/** Enquanto um build roda, as execuções do job são relidas neste intervalo. */
const LIVE_REFRESH_MS = 5000;

interface TimelineBar {
  readonly stage: JenkinsStageDetail;
  readonly state: BuildState;
  readonly left: number;
  readonly width: number;
  readonly duration: number;
}

/**
 * "Gerenciar jobs": todos os jobs do repositório (automáticos e manuais), com a escolha de
 * quais aparecem nas abas; o job escolhido mostra os últimos builds etapa por etapa e a
 * linha do tempo do build selecionado, como o Stage View do Jenkins.
 */
@Component({
  selector: 'app-jenkins-manage-dialog',
  imports: [Icon],
  styles: `
    .dialog {
      width: min(1180px, calc(100vw - 48px));
      height: min(720px, calc(100vh - 80px));
      grid-template-rows: auto 1fr auto;
    }

    .body {
      display: grid;
      grid-template-columns: minmax(240px, 340px) minmax(0, 1fr);
      gap: 14px;
      min-height: 0;
    }

    .jobs {
      min-height: 0;
      margin: 0;
      padding: 0;
      overflow: auto;
      list-style: none;
      border: 1px solid var(--capy-border);
      border-radius: var(--capy-radius);
    }

    .job {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 2px 8px;
      align-items: start;
      padding: 7px 10px;
      border-bottom: 1px solid color-mix(in srgb, var(--capy-border) 50%, transparent);
      cursor: pointer;
      outline: none;

      &:hover {
        background: var(--capy-hover);
      }

      &:focus-visible {
        box-shadow: inset 0 0 0 1px var(--capy-accent);
      }

      &.selected {
        background: var(--capy-selection, var(--capy-hover));
        box-shadow: inset 2px 0 0 var(--capy-accent);
      }

      &.hidden .name {
        color: var(--capy-text-faint);
      }

      input {
        margin: 2px 0 0;
        cursor: pointer;
      }
    }

    .name {
      font-size: 12px;
      font-weight: 500;
      overflow-wrap: anywhere;
    }

    .meta {
      grid-column: 2;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
      color: var(--capy-text-faint);
      font-size: 11px;
    }

    .tag {
      padding: 0 5px;
      font-size: 9.5px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      border: 1px solid var(--capy-border-strong);
      border-radius: 4px;
    }

    .missing {
      color: var(--capy-danger);
    }

    .detail {
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-width: 0;
      min-height: 0;
      overflow: hidden auto;
    }

    .detail-head {
      display: flex;
      gap: 8px;
      align-items: baseline;
      justify-content: space-between;

      h3,
      .section-title {
        flex: 1;
        min-width: 0;
      }

      h3 {
        margin: 0;
        font-size: 13px;
        overflow-wrap: anywhere;
      }
    }

    .hint {
      margin: 0;
      color: var(--capy-text-muted);
      font-size: 12px;
    }

    .error {
      color: var(--capy-danger);
    }

    .section-title {
      margin: 0;
      color: var(--capy-text-faint);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }

    .matrix-wrap {
      flex: none;
      overflow-x: auto;
      border: 1px solid var(--capy-border);
      border-radius: var(--capy-radius);
    }

    table {
      width: 100%;
      font-size: 11.5px;
      border-collapse: collapse;
    }

    th {
      padding: 6px 8px;
      color: var(--capy-text-muted);
      font-weight: 550;
      text-align: left;
      white-space: nowrap;
      border-bottom: 1px solid var(--capy-border);
    }

    td {
      padding: 0;
      border-bottom: 1px solid color-mix(in srgb, var(--capy-border) 50%, transparent);
    }

    tr.run {
      cursor: pointer;

      &:hover td {
        background: var(--capy-hover);
      }

      &.selected td:first-child {
        box-shadow: inset 2px 0 0 var(--capy-accent);
      }
    }

    .run-cell {
      display: grid;
      gap: 1px;
      padding: 5px 8px;
      white-space: nowrap;
    }

    .run-number {
      font-family: var(--capy-font-mono);
      font-weight: 600;
    }

    .muted {
      color: var(--capy-text-faint);
      font-size: 10.5px;
    }

    [data-state] {
      --state: var(--capy-text-faint);
    }

    [data-state='success'] {
      --state: var(--capy-success);
    }

    [data-state='failure'] {
      --state: var(--capy-danger);
    }

    [data-state='unstable'] {
      --state: var(--capy-lane-6);
    }

    [data-state='running'] {
      --state: var(--capy-accent);
    }

    .cell {
      display: block;
      min-width: 64px;
      margin: 3px;
      padding: 5px 7px;
      font-variant-numeric: tabular-nums;
      text-align: center;
      background: color-mix(in srgb, var(--state) 16%, transparent);
      border-radius: 4px;

      &[data-state='pending'] {
        color: var(--capy-text-faint);
        background: none;
      }

      &[data-state='running'] {
        animation: manage-pulse 1.4s ease-in-out infinite;
      }
    }

    .timeline {
      display: grid;
      grid-template-columns: minmax(110px, 200px) minmax(0, 1fr) 80px auto;
      gap: 6px 10px;
      align-items: center;
      font-size: 11.5px;
    }

    .bar-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .track {
      position: relative;
      height: 14px;
      background: color-mix(in srgb, var(--capy-border) 40%, transparent);
      border-radius: 3px;
    }

    .bar {
      position: absolute;
      top: 0;
      bottom: 0;
      min-width: 2px;
      background: var(--state);
      border-radius: 3px;
    }

    [data-state='running'] .bar {
      animation: manage-pulse 1.4s ease-in-out infinite;
    }

    .bar-time {
      color: var(--capy-text-muted);
      font-variant-numeric: tabular-nums;
      text-align: right;
    }

    .log {
      display: inline-flex;
      gap: 4px;
      align-items: center;
      height: 20px;
      padding: 0 7px;
      color: var(--state);
      font: inherit;
      font-size: 10.5px;
      font-weight: 600;
      background: color-mix(in srgb, var(--state) 15%, transparent);
      border: 0;
      border-radius: 10px;
      cursor: pointer;
    }

    .head-action {
      flex: none;
      display: inline-flex;
      white-space: nowrap;
      gap: 5px;
      align-items: center;
      height: 22px;
      padding: 0 8px;
      color: var(--capy-text-muted);
      font: inherit;
      font-size: 11px;
      background: none;
      border: 0;
      border-radius: var(--capy-radius);
      cursor: pointer;

      &:hover {
        color: var(--capy-text);
        background: var(--capy-hover);
      }
    }

    @keyframes manage-pulse {
      50% {
        opacity: 0.55;
      }
    }
  `,
  template: `
    <div class="dialog" role="dialog" aria-labelledby="manage-title">
      <h2 id="manage-title" class="dialog__title">Gerenciar jobs do Jenkins</h2>

      <div class="body">
        <ul class="jobs" aria-label="Jobs deste repositório">
          @for (job of jobs(); track job.url) {
            <li
              class="job"
              [class.selected]="job.url === selectedUrl()"
              [class.hidden]="!job.visible"
              tabindex="0"
              (click)="select(job)"
              (keydown.enter)="select(job)"
            >
              <input
                type="checkbox"
                [checked]="job.visible"
                [title]="
                  job.visible
                    ? 'Aparece nas abas · desmarque para esconder'
                    : 'Escondido · marque para mostrar'
                "
                [attr.aria-label]="'Exibir ' + job.name"
                (click)="$event.stopPropagation()"
                (change)="setVisible(job, $any($event.target).checked)"
              />
              <span class="name">{{ job.name }}</span>
              <span class="meta">
                <span>
                  <app-icon name="branch" [size]="10" /> {{ job.branch ?? 'branch desconhecida' }}
                </span>
                <span class="tag">{{ job.origin === 'manual' ? 'manual' : 'automático' }}</span>
                @if (job.missing) {
                  <span class="missing">não encontrado</span>
                }
              </span>
            </li>
          } @empty {
            <li class="job"><span class="name">Nenhum job neste repositório.</span></li>
          }
        </ul>

        <section class="detail">
          @if (selected(); as job) {
            <div class="detail-head">
              <h3>{{ job.name }}</h3>
              <button type="button" class="head-action" (click)="openInJenkins(job.url)">
                <app-icon name="external" [size]="12" /> Abrir no Jenkins
              </button>
              <button type="button" class="head-action" (click)="remove(job)">
                <app-icon name="trash" [size]="12" /> Excluir da lista
              </button>
            </div>

            @if (error(); as message) {
              <p class="hint error">{{ message }}</p>
            } @else if (loading() && !runs().length) {
              <p class="hint">Buscando os últimos builds…</p>
            } @else if (!runs().length) {
              <p class="hint">Este job ainda não tem builds.</p>
            } @else {
              <p class="section-title">
                Últimos builds · clique num build para ver a linha do tempo
              </p>
              <div class="matrix-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Build</th>
                      @for (name of stageNames(); track name) {
                        <th>{{ name }}</th>
                      }
                    </tr>
                  </thead>
                  <tbody>
                    @for (run of runs(); track run.number) {
                      @let runSt = state(run.status);
                      <tr
                        class="run"
                        [class.selected]="run.number === selectedRun()?.number"
                        (click)="selectedRunNumber.set(run.number)"
                      >
                        <td>
                          <span class="run-cell" [attr.data-state]="runSt">
                            <span class="run-number" [style.color]="'var(--state)'"
                              >#{{ run.number }}</span
                            >
                            <span class="muted">
                              {{ ago(run.startTime) }} · {{ runDuration(run) }}
                            </span>
                          </span>
                        </td>
                        @for (name of stageNames(); track name) {
                          @let stage = stageOf(run, name);
                          <td>
                            @if (stage) {
                              @let st = state(stage.status);
                              <span
                                class="cell"
                                [attr.data-state]="st"
                                [title]="name + ' — ' + label(st)"
                              >
                                {{ st === 'pending' ? '—' : duration(stage) }}
                              </span>
                            } @else {
                              <span class="cell" data-state="pending">—</span>
                            }
                          </td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>

              @if (selectedRun(); as run) {
                <div class="detail-head">
                  <p class="section-title">
                    Linha do tempo · #{{ run.number }} · {{ label(state(run.status)) }} ·
                    {{ runDuration(run) }}
                  </p>
                  <button type="button" class="head-action" (click)="viewLog(job, run)">
                    <app-icon name="terminal" [size]="12" /> Ver console
                  </button>
                </div>
                <div class="timeline">
                  @for (bar of timeline(); track bar.stage.id) {
                    <span class="bar-name" [title]="bar.stage.name">{{ bar.stage.name }}</span>
                    <span class="track" [attr.data-state]="bar.state" [title]="label(bar.state)">
                      @if (bar.state !== 'pending') {
                        <span
                          class="bar"
                          [style.left.%]="bar.left"
                          [style.width.%]="bar.width"
                        ></span>
                      }
                    </span>
                    <span class="bar-time">
                      {{ bar.state === 'pending' ? 'não executada' : formatMs(bar.duration) }}
                    </span>
                    <span [attr.data-state]="bar.state">
                      @if (
                        bar.state === 'failure' ||
                        bar.state === 'unstable' ||
                        bar.state === 'running'
                      ) {
                        <button type="button" class="log" (click)="viewLog(job, run, bar.stage)">
                          <app-icon name="terminal" [size]="10" /> Log
                        </button>
                      }
                    </span>
                  } @empty {
                    <p class="hint">Este build não tem etapas.</p>
                  }
                </div>
              }
            }
          } @else {
            <p class="hint">
              Marque os jobs que devem aparecer nas abas do Jenkins. Clique num job para ver os
              últimos builds, etapa por etapa.
            </p>
          }
        </section>
      </div>

      <div class="dialog__actions">
        <button type="button" class="button button--primary" (click)="ref.close()">Fechar</button>
      </div>
    </div>
  `,
})
export class JenkinsManageDialog {
  protected readonly ref = inject(DialogRef);
  private readonly jenkins = inject(JenkinsStore);
  private readonly dialogs = inject(DialogService);
  private readonly notifications = inject(NotificationsStore);

  protected readonly now = signal(Date.now());
  protected readonly selectedUrl = signal<string | null>(null);
  protected readonly runs = signal<readonly JenkinsRun[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly selectedRunNumber = signal<number | null>(null);
  private request = 0;

  /** Visíveis primeiro, depois por branch e nome. */
  protected readonly jobs = computed(() =>
    [...this.jenkins.allJobs()].sort(
      (a, b) =>
        Number(b.visible) - Number(a.visible) ||
        (a.branch ?? '~').localeCompare(b.branch ?? '~') ||
        a.name.localeCompare(b.name),
    ),
  );

  protected readonly selected = computed(
    () => this.jenkins.allJobs().find((job) => job.url === this.selectedUrl()) ?? null,
  );

  /** Colunas da matriz: as etapas na ordem em que aparecem, do build mais novo ao mais velho. */
  protected readonly stageNames = computed(() => {
    const names: string[] = [];
    for (const run of this.runs()) {
      for (const stage of run.stages) if (!names.includes(stage.name)) names.push(stage.name);
    }
    return names;
  });

  protected readonly selectedRun = computed(() => {
    const runs = this.runs();
    return runs.find((run) => run.number === this.selectedRunNumber()) ?? runs[0] ?? null;
  });

  /** Barras como no Stage View: início e tamanho de cada etapa relativos ao build inteiro. */
  protected readonly timeline = computed<readonly TimelineBar[]>(() => {
    const run = this.selectedRun();
    if (!run) return [];
    const now = this.now();
    const total = Math.max(1, this.runMs(run, now));
    return run.stages.map((stage) => {
      const duration = stageDuration(stage, now);
      const offset = stage.startTime ? Math.max(0, stage.startTime - run.startTime) : 0;
      const left = Math.min(100, (offset / total) * 100);
      return {
        stage,
        state: stageState(stage.status),
        duration,
        left,
        width: Math.min(100 - left, (duration / total) * 100),
      };
    });
  });

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), 1000);
    const live = setInterval(() => {
      const job = this.selected();
      if (job && this.runs().some((run) => stageState(run.status) === 'running')) {
        void this.load(job, true);
      }
    }, LIVE_REFRESH_MS);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(clock);
      clearInterval(live);
    });
    const first = this.jobs()[0];
    if (first) this.select(first);
  }

  protected select(job: JenkinsJob): void {
    if (job.url === this.selectedUrl()) return;
    this.selectedUrl.set(job.url);
    this.selectedRunNumber.set(null);
    this.runs.set([]);
    void this.load(job, false);
  }

  private async load(job: JenkinsJob, quiet: boolean): Promise<void> {
    const request = ++this.request;
    if (!quiet) {
      this.loading.set(true);
      this.error.set(null);
    }
    if (job.missing) {
      this.loading.set(false);
      this.error.set('Este job não foi encontrado no Jenkins (renomeado ou apagado?).');
      return;
    }
    try {
      const runs = await this.jenkins.runs(job.url);
      if (request === this.request) this.runs.set(runs);
    } catch (error) {
      if (request === this.request && !quiet) this.error.set(errorMessage(error));
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }

  protected async setVisible(job: JenkinsJob, visible: boolean): Promise<void> {
    try {
      await this.jenkins.setVisible(job.name, visible);
    } catch (error) {
      this.error.set(errorMessage(error));
    }
  }

  protected stageOf(run: JenkinsRun, name: string): JenkinsStageDetail | undefined {
    return run.stages.find((stage) => stage.name === name);
  }

  protected state(status: string): BuildState {
    return stageState(status);
  }

  protected label(state: BuildState): string {
    return STATE_LABEL[state];
  }

  protected duration(stage: JenkinsStageDetail): string {
    return formatDuration(stageDuration(stage, this.now()));
  }

  protected formatMs(ms: number): string {
    return formatDuration(ms);
  }

  private runMs(run: JenkinsRun, now: number): number {
    return stageState(run.status) === 'running'
      ? Math.max(run.duration, now - run.startTime)
      : run.duration;
  }

  protected runDuration(run: JenkinsRun): string {
    return formatDuration(this.runMs(run, this.now()));
  }

  protected ago(ms: number): string {
    return relativeDate(ms / 1000, this.now());
  }

  protected viewLog(job: JenkinsJob, run: JenkinsRun, stage?: JenkinsStageDetail): void {
    void this.dialogs.jenkinsLog({
      title: `${job.name} #${run.number}${stage ? ` · etapa ${stage.name}` : ''}`,
      buildUrl: run.url,
      stage: stage?.name,
    });
  }

  protected remove(job: JenkinsJob): Promise<void> {
    return removeJenkinsJob(job, this.dialogs, this.jenkins, this.notifications);
  }

  protected openInJenkins(url: string): void {
    void this.jenkins.open(url);
  }
}
