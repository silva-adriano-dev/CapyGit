import { Component, inject } from '@angular/core';
import type { RepoInfo } from '../../../../shared/types';
import { RepositoryStore } from '../../core/state/repository.store';
import { Icon } from '../../shared/icon/icon';
import { Logo } from '../../shared/logo/logo';

/** Uma aba por repositório aberto (R6); o "+" volta à tela inicial para abrir outro. */
@Component({
  selector: 'app-tab-bar',
  imports: [Icon, Logo],
  styleUrl: './tab-bar.scss',
  template: `
    <div class="tab-bar__brand">
      <app-logo [size]="18" />
      <span>CapyGit</span>
    </div>
    <div class="tab-bar__tabs" role="tablist" aria-label="Repositórios abertos">
      @for (tab of store.tabs(); track tab.id) {
        @let active = tab.id === store.repo()?.id;
        <div
          class="tab-bar__tab"
          role="tab"
          tabindex="0"
          [class.tab-bar__tab--active]="active"
          [attr.aria-selected]="active"
          [title]="tab.path"
          (click)="store.activate(tab)"
          (keydown.enter)="store.activate(tab)"
          (auxclick)="closeOnMiddleClick(tab, $event)"
        >
          <app-icon name="folder-git" [size]="14" />
          <span class="tab-bar__name">{{ tab.name }}</span>
          <button
            type="button"
            class="icon-button tab-bar__close"
            [title]="'Fechar ' + tab.name"
            (click)="close(tab, $event)"
          >
            <app-icon name="close" [size]="12" />
          </button>
        </div>
      }
      @if (!store.repo()) {
        <div class="tab-bar__tab tab-bar__tab--active" role="tab" aria-selected="true">
          <app-icon name="plus" [size]="14" />
          <span class="tab-bar__name">Início</span>
        </div>
      } @else {
        <button
          type="button"
          class="icon-button tab-bar__new"
          title="Abrir outro repositório"
          (click)="store.goHome()"
        >
          <app-icon name="plus" [size]="15" />
        </button>
      }
    </div>
  `,
})
export class TabBar {
  protected readonly store = inject(RepositoryStore);

  protected close(tab: RepoInfo, event: Event): void {
    event.stopPropagation();
    void this.store.closeTab(tab.id);
  }

  protected closeOnMiddleClick(tab: RepoInfo, event: MouseEvent): void {
    if (event.button === 1) this.close(tab, event);
  }
}
