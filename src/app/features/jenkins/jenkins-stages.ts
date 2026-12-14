import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { JenkinsStageDetail } from '../../../../shared/types';
import { Icon } from '../../shared/icon/icon';
import { formatDuration, stageDuration, stageState, STATE_LABEL } from './jenkins-format';

/** Etapas do build em sequência, como no Stage View, com a duração de cada uma. */
@Component({
  selector: 'app-jenkins-stages',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 2px;
      align-items: center;
    }

    .stage {
      --state: var(--capy-text-faint);

      display: inline-flex;
      gap: 6px;
      align-items: center;
      height: 24px;
      padding: 0 8px;
      font-size: 11.5px;
      white-space: nowrap;
      background: color-mix(in srgb, var(--state) 12%, transparent);
      border: 1px solid color-mix(in srgb, var(--state) 40%, transparent);
      border-radius: 12px;

      &[data-state='success'] {
        --state: var(--capy-success);
      }

      &[data-state='failure'] {
        --state: var(--capy-danger);
      }

      &[data-state='unstable'] {
        --state: var(--capy-lane-6);
      }

      &[data-state='running'] {
        --state: var(--capy-accent);
      }

      &[data-state='pending'] {
        opacity: 0.55;
      }
    }

    .dot {
      width: 7px;
      height: 7px;
      background: var(--state);
      border-radius: 50%;
    }

    [data-state='running'] .dot {
      animation: stage-pulse 1.2s ease-in-out infinite;
    }

    .time {
      color: var(--capy-text-muted);
      font-variant-numeric: tabular-nums;
    }

    .arrow {
      color: var(--capy-text-faint);
    }

    .log {
      display: inline-flex;
      gap: 4px;
      align-items: center;
      height: 18px;
      margin-right: -4px;
      padding: 0 6px;
      color: var(--state);
      font: inherit;
      font-size: 10.5px;
      font-weight: 600;
      background: color-mix(in srgb, var(--state) 15%, transparent);
      border: 0;
      border-radius: 9px;
      cursor: pointer;

      &:hover {
        background: color-mix(in srgb, var(--state) 28%, transparent);
      }
    }

    .empty {
      color: var(--capy-text-faint);
      font-size: 11.5px;
    }

    @keyframes stage-pulse {
      50% {
        opacity: 0.3;
      }
    }
  `,
  template: `
    @for (stage of stages(); track stage.id; let last = $last) {
      @let state = stateOf(stage);
      <span class="stage" [attr.data-state]="state" [title]="stage.name + ' — ' + label(state)">
        <span class="dot"></span>
        {{ stage.name }}
        @if (state !== 'pending') {
          <span class="time">{{ duration(stage) }}</span>
        }
        @if (state === 'failure' || state === 'unstable' || state === 'running') {
          <button type="button" class="log" (click)="viewLog.emit(stage)">
            <app-icon name="terminal" [size]="10" /> {{ state === 'running' ? 'Log' : 'Ver log' }}
          </button>
        }
      </span>
      @if (!last) {
        <app-icon class="arrow" name="chevron-right" [size]="11" />
      }
    } @empty {
      <span class="empty">Sem etapas (o job não tem Stage View).</span>
    }
  `,
})
export class JenkinsStages {
  readonly stages = input.required<readonly JenkinsStageDetail[]>();
  /** Relógio de quem mostra: a etapa em andamento conta até este instante. */
  readonly now = input.required<number>();
  readonly viewLog = output<JenkinsStageDetail>();

  protected stateOf(stage: JenkinsStageDetail) {
    return stageState(stage.status);
  }

  protected label(state: ReturnType<typeof stageState>): string {
    return STATE_LABEL[state];
  }

  protected duration(stage: JenkinsStageDetail): string {
    return formatDuration(stageDuration(stage, this.now()));
  }
}
