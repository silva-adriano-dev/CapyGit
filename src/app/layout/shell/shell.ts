import { Component, computed, inject } from '@angular/core';
import { RepositoryStore } from '../../core/state/repository.store';
import { BranchDropMenu } from '../../features/branch-drag/branch-drop-menu';
import { ConflictResolver } from '../../features/conflict-resolver/conflict-resolver';
import { FileViewer } from '../../features/file-viewer/file-viewer';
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
    BranchDropMenu,
    ConflictResolver,
    DetailsPanel,
    FileViewer,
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
    @if (!sideTabs()) {
      <app-tab-bar />
    }
    <app-toolbar />
    <div class="shell__workspace">
      @if (sideTabs()) {
        <app-tab-bar [style.width.px]="layout.tabs()" />
        <app-resize-handle
          panel="tabs"
          orientation="vertical"
          [direction]="1"
          label="Redimensionar lista de repositórios"
        />
      }
      <app-sidebar [style.width.px]="layout.sidebar()" />
      <app-resize-handle
        panel="sidebar"
        orientation="vertical"
        [direction]="1"
        label="Redimensionar painel lateral"
      />
      <main class="shell__center">
        @if (store.repo()) {
          <!-- A árvore continua montada por baixo para manter a rolagem ao fechar o arquivo. -->
          <app-commit-graph [class.shell__hidden]="store.diffRequest() || store.conflictPath()" />
          @if (store.conflictPath()) {
            <!-- Carregado só quando há conflito para resolver. -->
            @defer {
              <app-conflict-resolver />
            }
          } @else if (store.diffRequest()) {
            @defer {
              <app-file-viewer />
            }
          }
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
    <app-branch-drop-menu />
  `,
})
export class Shell {
  protected readonly layout = inject(PanelLayoutStore);
  protected readonly store = inject(RepositoryStore);
  protected readonly sideTabs = computed(() => this.layout.tabsPosition() === 'side');
}
