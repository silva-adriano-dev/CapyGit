import { CdkDrag, CdkDragDrop, CdkDragPlaceholder, CdkDropList } from '@angular/cdk/drag-drop';
import { Component, computed, inject } from '@angular/core';
import type { RepoInfo } from '../../../../shared/types';
import { RepositoryStore } from '../../core/state/repository.store';
import { Icon } from '../../shared/icon/icon';
import { Logo } from '../../shared/logo/logo';
import { PanelLayoutStore } from '../panel-layout.store';

/**
 * Uma aba por repositório aberto (R6); o "+" volta à tela inicial para abrir outro. As abas
 * mudam de lugar arrastando e, quando não cabem numa linha, quebram em linhas novas. Também
 * podem virar uma lista na lateral esquerda (configurável pelo botão no fim da barra).
 */
@Component({
  selector: 'app-tab-bar',
  imports: [Icon, Logo, CdkDropList, CdkDrag, CdkDragPlaceholder],
  styleUrl: './tab-bar.scss',
  host: { '[class.tab-bar--side]': 'side()' },
  template: `
    <div class="tab-bar__brand">
      <app-logo [size]="18" />
      <span>CapyGit</span>
    </div>
    <div
      class="tab-bar__tabs"
      role="tablist"
      aria-label="Repositórios abertos"
      cdkDropList
      [cdkDropListOrientation]="side() ? 'vertical' : 'mixed'"
      (cdkDropListDropped)="drop($event)"
    >
      @for (tab of store.tabs(); track tab.id) {
        @let active = tab.id === store.repo()?.id;
        <div
          cdkDrag
          cdkDragBoundary="app-tab-bar"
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
          <div *cdkDragPlaceholder class="tab-bar__placeholder"></div>
        </div>
      }
    </div>
    @if (!store.repo()) {
      <div class="tab-bar__tab tab-bar__tab--active" role="tab" aria-selected="true">
        <app-icon name="plus" [size]="14" />
        <span class="tab-bar__name">Início</span>
      </div>
    }
    <div class="tab-bar__actions">
      @if (store.repo()) {
        <button
          type="button"
          class="icon-button tab-bar__new"
          title="Abrir outro repositório"
          (click)="store.goHome()"
        >
          <app-icon name="plus" [size]="15" />
        </button>
      }
      <button
        type="button"
        class="icon-button tab-bar__new"
        [title]="
          side()
            ? 'Mostrar as abas numa barra no topo'
            : 'Mostrar as abas como lista na lateral esquerda (útil com muitos repositórios)'
        "
        (click)="layout.setTabsPosition(side() ? 'top' : 'side')"
      >
        <app-icon [name]="side() ? 'panel-top' : 'panel-left'" [size]="15" />
      </button>
    </div>
  `,
})
export class TabBar {
  protected readonly store = inject(RepositoryStore);
  protected readonly layout = inject(PanelLayoutStore);
  protected readonly side = computed(() => this.layout.tabsPosition() === 'side');

  protected drop(event: CdkDragDrop<unknown>): void {
    this.store.moveTab(event.previousIndex, event.currentIndex);
  }

  protected close(tab: RepoInfo, event: Event): void {
    event.stopPropagation();
    void this.store.closeTab(tab.id);
  }

  protected closeOnMiddleClick(tab: RepoInfo, event: MouseEvent): void {
    if (event.button === 1) this.close(tab, event);
  }
}
