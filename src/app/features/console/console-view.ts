import { ChangeDetectionStrategy, Component, effect, ElementRef, inject } from '@angular/core';
import { CommandLogStore } from '../../core/command-log/command-log.store';

/** Console com os comandos Git executados pelo app (X3) — útil para aprender o que cada botão faz. */
@Component({
  selector: 'app-console-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
      height: 100%;
      overflow: auto;
      padding: 8px 12px;
      line-height: 18px;
    }

    .line {
      display: flex;
      gap: 10px;
      white-space: pre-wrap;
      word-break: break-all;
    }

    .prompt {
      color: var(--capy-accent);
      user-select: none;
    }

    .meta {
      margin-left: auto;
      color: var(--capy-text-faint);
      white-space: nowrap;
    }

    .error {
      padding-left: 18px;
      color: var(--capy-danger);
      white-space: pre-wrap;
    }

    .empty {
      color: var(--capy-text-faint);
    }
  `,
  host: { class: 'mono' },
  template: `
    @for (entry of log.entries(); track entry.id) {
      <div class="line">
        <span class="prompt">$</span>
        <span>git {{ entry.args.join(' ') }}</span>
        <span class="meta">{{ entry.durationMs }} ms</span>
      </div>
      @if (entry.error) {
        <div class="error">{{ entry.error }}</div>
      }
    } @empty {
      <span class="empty">$ os comandos Git executados aparecem aqui</span>
    }
  `,
})
export class ConsoleView {
  protected readonly log = inject(CommandLogStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    effect(() => {
      this.log.entries();
      queueMicrotask(() => {
        const element = this.host.nativeElement;
        element.scrollTop = element.scrollHeight;
      });
    });
  }
}
