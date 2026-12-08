import { Component, inject } from '@angular/core';
import { RepositoryStore } from '../../core/state/repository.store';
import { CommitGraph } from '../../features/graph/commit-graph';
import { Welcome } from '../../features/welcome/welcome';
import { BottomPanel } from '../bottom-panel/bottom-panel';
import { DetailsPanel } from '../details-panel/details-panel';
import { Notifications } from '../notifications/notifications';
import { PanelLayoutStore } from '../panel-layout.store';
import { ResizeHandle } from '../resize-handle/resize-handle';
import { Sidebar } from '../sidebar/sidebar';
import { StatusBar } from '../status-bar/status-bar';
import { TabBar } from '../tab-bar/tab-bar';
import { Toolbar } from '../toolbar/toolbar';

@Component({
  selector: 'app-shell',
  imports: [
    BottomPanel,
    CommitGraph,
    DetailsPanel,
    Notifications,
    ResizeHandle,
    Sidebar,
    StatusBar,
    TabBar,
    Toolbar,
    Welcome,
  ],
  styleUrl: './shell.scss',
  template: `
    <app-tab-bar />
    <app-toolbar />
    <div class="shell__workspace">
      <app-sidebar [style.width.px]="layout.sidebar()" />
      <app-resize-handle
        panel="sidebar"
        orientation="vertical"
        [direction]="1"
        label="Redimensionar painel lateral"
      />
      <main class="shell__center">
        @if (store.repo()) {
          <app-commit-graph />
        } @else {
          <app-welcome />
        }
      </main>
      <app-resize-handle
        panel="details"
        orientation="vertical"
        [direction]="-1"
        label="Redimensionar painel de detalhes"
      />
      <app-details-panel [style.width.px]="layout.details()" />
    </div>
    <app-resize-handle
      panel="bottom"
      orientation="horizontal"
      [direction]="-1"
      label="Redimensionar painel inferior"
    />
    <app-bottom-panel [style.height.px]="layout.bottom()" />
    <app-status-bar />
    <app-notifications />
  `,
})
export class Shell {
  protected readonly layout = inject(PanelLayoutStore);
  protected readonly store = inject(RepositoryStore);
}
