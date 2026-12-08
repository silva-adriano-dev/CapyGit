import { Component, computed, inject } from '@angular/core';
import { CommandLogStore } from '../../core/command-log/command-log.store';
import { RepositoryStore } from '../../core/state/repository.store';
import { ConflictsView } from '../../features/conflicts/conflicts-view';
import { ConsoleView } from '../../features/console/console-view';
import { DiffView } from '../../features/diff/diff-view';
import { Icon } from '../../shared/icon/icon';
import { IconName } from '../../shared/icon/icons';
import { BottomPanelStore, BottomTabId } from './bottom-panel.store';

interface BottomTab {
  readonly id: BottomTabId;
  readonly label: string;
  readonly icon: IconName;
}

const TABS: readonly BottomTab[] = [
  { id: 'diff', label: 'Diff', icon: 'file-diff' },
  { id: 'conflicts', label: 'Conflitos', icon: 'merge' },
  { id: 'history', label: 'Histórico do arquivo', icon: 'history' },
  { id: 'console', label: 'Console', icon: 'terminal' },
];

@Component({
  selector: 'app-bottom-panel',
  imports: [ConflictsView, ConsoleView, DiffView, Icon],
  styleUrl: './bottom-panel.scss',
  template: `
    <div class="bottom-panel__tabs" role="tablist" aria-label="Painel inferior">
      @for (tab of tabs; track tab.id; let index = $index) {
        <button
          type="button"
          role="tab"
          class="bottom-panel__tab"
          [id]="'bottom-tab-' + tab.id"
          [attr.aria-selected]="tab.id === panel.active()"
          aria-controls="bottom-tabpanel"
          [tabindex]="tab.id === panel.active() ? 0 : -1"
          (click)="panel.show(tab.id)"
          (keydown)="moveFocus($event, index)"
        >
          <app-icon [name]="tab.icon" [size]="14" />
          {{ tab.label }}
          @if (tab.id === 'conflicts' && conflictCount()) {
            <span class="badge badge--danger">{{ conflictCount() }}</span>
          }
          @if (tab.id === 'console' && commandCount()) {
            <span class="badge">{{ commandCount() }}</span>
          }
        </button>
      }
    </div>
    <div
      id="bottom-tabpanel"
      class="bottom-panel__content"
      role="tabpanel"
      [attr.aria-labelledby]="'bottom-tab-' + panel.active()"
    >
      @switch (panel.active()) {
        @case ('diff') {
          <app-diff-view />
        }
        @case ('conflicts') {
          <app-conflicts-view />
        }
        @case ('history') {
          <p class="bottom-panel__placeholder">
            O histórico por arquivo e o blame chegam na Fase 7.
          </p>
        }
        @case ('console') {
          <app-console-view />
        }
      }
    </div>
  `,
})
export class BottomPanel {
  protected readonly panel = inject(BottomPanelStore);
  private readonly store = inject(RepositoryStore);
  private readonly log = inject(CommandLogStore);

  protected readonly tabs = TABS;
  protected readonly conflictCount = computed(() => this.store.status()?.conflicted.length ?? 0);
  protected readonly commandCount = computed(() => this.log.entries().length);

  /** Setas esquerda/direita percorrem as abas, como pede o padrão WAI-ARIA de tabs. */
  protected moveFocus(event: KeyboardEvent, index: number): void {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (index + step + TABS.length) % TABS.length;
    this.panel.show(TABS[next].id);
    const tabList = (event.currentTarget as HTMLElement).parentElement;
    (tabList?.children[next] as HTMLElement | undefined)?.focus();
  }
}
