import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  viewChild,
} from '@angular/core';
import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { RepositoryStore } from '../../core/state/repository.store';
import { Icon } from '../../shared/icon/icon';
import { TerminalStore } from './terminal.store';

/**
 * Aba "Terminal": shells de verdade (PowerShell, cmd, Git Bash, bash…) abertos na pasta do
 * repositório, como o terminal integrado do VS Code. Dá para rodar o `claude` aqui.
 */
@Component({
  selector: 'app-terminal-view',
  imports: [CdkMenu, CdkMenuItem, CdkMenuTrigger, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './terminal-view.scss',
  template: `
    <div class="terminal__bar">
      <div class="terminal__tabs" role="tablist" aria-label="Terminais abertos">
        @for (tab of terminals.tabs(); track tab.id; let index = $index) {
          <span
            class="terminal__tab"
            role="tab"
            tabindex="0"
            [attr.aria-selected]="tab.id === terminals.activeId()"
            [class.terminal__tab--exited]="tab.exited"
            [title]="tab.exited ? tab.label + ' (encerrado)' : tab.label"
            (click)="terminals.select(tab.id)"
            (keydown.enter)="terminals.select(tab.id)"
          >
            <app-icon name="terminal" [size]="12" />
            {{ index + 1 }}: {{ tab.label }}
            <button
              type="button"
              class="terminal__close"
              title="Fechar este terminal (encerra o processo)"
              (click)="$event.stopPropagation(); terminals.close(tab.id)"
            >
              <app-icon name="close" [size]="10" />
            </button>
          </span>
        }
      </div>
      @if (terminals.activeId(); as activeId) {
        <button
          type="button"
          class="terminal__action terminal__action--alone"
          title="Fechar o terminal aberto (encerra o processo que está rodando nele)"
          (click)="terminals.close(activeId)"
        >
          <app-icon name="close" [size]="12" /> Fechar
        </button>
      }
      <div class="terminal__new">
        <button
          type="button"
          class="terminal__action"
          [disabled]="!repository.repo() || !terminals.defaultShell() || terminals.creating()"
          [title]="
            'Abrir um terminal ' +
            (terminals.defaultShell()?.label ?? '') +
            ' na pasta do repositório'
          "
          (click)="terminals.create()"
        >
          <app-icon name="plus" [size]="12" />
          {{ terminals.defaultShell()?.label ?? 'Terminal' }}
        </button>
        <button
          type="button"
          class="terminal__action terminal__action--menu"
          title="Escolher o shell"
          [disabled]="!repository.repo() || !terminals.shells().length"
          [cdkMenuTriggerFor]="shellMenu"
        >
          <app-icon name="chevron-down" [size]="12" />
        </button>
      </div>
    </div>

    <div class="terminal__body">
      @if (terminals.activeId()) {
        <div #host class="terminal__host"></div>
      } @else {
        <div class="terminal__empty">
          <p>
            Um terminal de verdade aberto na pasta do repositório, para rodar qualquer comando (por
            exemplo, <code>claude</code>). Escolha o shell na setinha ao lado de
            <strong>{{ terminals.defaultShell()?.label ?? 'Terminal' }}</strong>; o app lembra a
            escolha.
          </p>
          <p class="terminal__keys">
            Ctrl+C copia se houver texto selecionado (senão interrompe o comando) · Ctrl+V cola ·
            botão direito copia ou cola · Shift+Enter quebra a linha no Claude.
          </p>
          <button
            type="button"
            class="button button--primary"
            [disabled]="!repository.repo() || !terminals.defaultShell() || terminals.creating()"
            (click)="terminals.create()"
          >
            Abrir terminal
          </button>
        </div>
      }
    </div>

    <ng-template #shellMenu>
      <div class="menu" cdkMenu>
        @for (shell of terminals.shells(); track shell.id) {
          @if (shell.id === 'claude') {
            <div class="menu__separator"></div>
          }
          <button
            class="menu__item"
            cdkMenuItem
            [title]="
              shell.id === 'claude'
                ? 'Abre o shell padrão já rodando o claude; quando ele terminar, o terminal continua aberto. Precisa do Claude Code instalado.'
                : 'Abrir um terminal ' + shell.label
            "
            (cdkMenuItemTriggered)="terminals.create(shell.id)"
          >
            <app-icon [name]="shell.id === 'claude' ? 'pointer' : 'terminal'" [size]="14" />
            {{ shell.label }}
            @if (shell.id === terminals.defaultShell()?.id) {
              <span class="terminal__default">padrão</span>
            }
          </button>
        }
      </div>
    </ng-template>
  `,
})
export class TerminalView {
  protected readonly terminals = inject(TerminalStore);
  protected readonly repository = inject(RepositoryStore);
  private readonly host = viewChild<ElementRef<HTMLElement>>('host');

  constructor() {
    void this.terminals.loadShells();
    // Mostra o terminal escolhido no contêiner (o xterm continua vivo fora da aba).
    afterRenderEffect(() => {
      const id = this.terminals.activeId();
      const host = this.host()?.nativeElement;
      if (id && host) this.terminals.attach(id, host);
    });
    // Redimensionar o painel ajusta colunas e linhas do shell.
    const observer = new ResizeObserver(() => {
      const id = this.terminals.activeId();
      if (id) this.terminals.fit(id);
    });
    const body = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    observer.observe(body);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }
}
