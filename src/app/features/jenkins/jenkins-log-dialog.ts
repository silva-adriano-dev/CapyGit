import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import type { JenkinsLog } from '../../../../shared/types';
import { errorMessage } from '../../core/api/capygit-api';
import { Icon } from '../../shared/icon/icon';
import { JenkinsStore } from './jenkins.store';

export interface JenkinsLogDialogData {
  /** Ex.: `api-develop #88 · etapa Testes`. */
  readonly title: string;
  readonly buildUrl: string;
  /** Etapa que motivou abrir o log: a primeira linha com o nome dela ganha destaque. */
  readonly stage?: string;
}

const LIVE_REFRESH_MS = 3000;
const ERROR_LINE = /\b(error|erro|exception|failed|failure|fatal)\b/i;

/** Console do build, como o "Console Output" do Jenkins; acompanha ao vivo se ainda roda. */
@Component({
  selector: 'app-jenkins-log-dialog',
  imports: [Icon],
  styles: `
    .dialog {
      width: min(1100px, calc(100vw - 48px));
      height: min(760px, calc(100vh - 80px));
      grid-template-rows: auto auto 1fr auto;
    }

    .head {
      display: flex;
      gap: 8px;
      align-items: center;
    }

    .live {
      display: inline-flex;
      gap: 6px;
      align-items: center;
      color: var(--capy-accent);
      font-size: 11px;
      font-weight: 600;

      &::before {
        width: 7px;
        height: 7px;
        content: '';
        background: currentColor;
        border-radius: 50%;
        animation: live 1.2s ease-in-out infinite;
      }
    }

    .note {
      margin: 0;
      color: var(--capy-text-faint);
      font-size: 11px;
    }

    .console {
      min-height: 0;
      margin: 0;
      padding: 10px 12px;
      overflow: auto;
      color: var(--capy-text);
      font-family: var(--capy-font-mono);
      font-size: 11.5px;
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-word;
      background: var(--capy-bg);
      border: 1px solid var(--capy-border);
      border-radius: var(--capy-radius);
    }

    .line--error {
      color: var(--capy-danger);
    }

    .line--stage {
      color: var(--capy-accent);
      font-weight: 600;
    }

    .actions {
      display: flex;
      gap: 8px;
      justify-content: flex-end;
    }

    .actions .left {
      margin-right: auto;
    }

    @keyframes live {
      50% {
        opacity: 0.3;
      }
    }
  `,
  template: `
    <div class="dialog" role="dialog" aria-labelledby="log-title">
      <div class="head">
        <h2 id="log-title" class="dialog__title">{{ data.title }}</h2>
        @if (log()?.building) {
          <span class="live">ao vivo</span>
        }
      </div>
      @if (error(); as error) {
        <p class="note">{{ error }}</p>
      } @else if (log()?.truncated) {
        <p class="note">Mostrando só o final do console (ele é muito grande).</p>
      } @else {
        <p class="note">Linhas com erro ficam em vermelho.</p>
      }
      <pre
        class="console"
        #console
        (scroll)="onScroll()"
      >@for (line of lines(); track $index) {<span [class.line--error]="isError(line)" [class.line--stage]="isStage(line)">{{ line }}
</span>} @empty {{{ loading() ? 'Carregando o console…' : '' }}}</pre>
      <div class="actions">
        <button type="button" class="button left" [disabled]="!firstError()" (click)="goToError()">
          <app-icon name="warning" [size]="13" /> Ir para o primeiro erro
        </button>
        <button type="button" class="button" (click)="openInJenkins()">
          <app-icon name="external" [size]="13" /> Abrir no Jenkins
        </button>
        <button type="button" class="button button--primary" cdkFocusInitial (click)="ref.close()">
          Fechar
        </button>
      </div>
    </div>
  `,
})
export class JenkinsLogDialog {
  protected readonly data = inject<JenkinsLogDialogData>(DIALOG_DATA);
  protected readonly ref = inject(DialogRef);
  private readonly jenkins = inject(JenkinsStore);
  private readonly injector = inject(Injector);
  private readonly consoleRef = viewChild.required<ElementRef<HTMLElement>>('console');

  protected readonly log = signal<JenkinsLog | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly lines = computed(() => this.log()?.text.split('\n') ?? []);
  protected readonly firstError = computed(
    () => this.lines().findIndex((line) => this.isError(line)) + 1,
  );
  /** Enquanto o usuário não rola para cima, o console acompanha o fim, como no Jenkins. */
  private followTail = true;

  constructor() {
    void this.load();
    const timer = setInterval(() => {
      if (this.log()?.building) void this.load();
    }, LIVE_REFRESH_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected isError(line: string): boolean {
    return ERROR_LINE.test(line);
  }

  protected isStage(line: string): boolean {
    return !!this.data.stage && line.includes(`(${this.data.stage})`);
  }

  protected onScroll(): void {
    const element = this.consoleRef().nativeElement;
    this.followTail = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
  }

  protected goToError(): void {
    const index = this.firstError() - 1;
    const line = this.consoleRef().nativeElement.children[index] as HTMLElement | undefined;
    this.followTail = false;
    line?.scrollIntoView({ block: 'center' });
  }

  protected openInJenkins(): void {
    void this.jenkins.open(`${this.data.buildUrl}console`);
  }

  private async load(): Promise<void> {
    try {
      this.log.set(await this.jenkins.log(this.data.buildUrl));
      this.error.set(null);
      if (this.followTail) {
        afterNextRender(
          () => {
            const element = this.consoleRef().nativeElement;
            element.scrollTop = element.scrollHeight;
          },
          { injector: this.injector },
        );
      }
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }
}
