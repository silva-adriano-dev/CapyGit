import { CdkContextMenuTrigger, CdkMenu, CdkMenuItem } from '@angular/cdk/menu';
import { Component, computed, effect, inject, untracked, viewChild } from '@angular/core';
import { GitActions } from '../../core/state/git-actions';
import { RepositoryStore } from '../../core/state/repository.store';
import { Icon } from '../../shared/icon/icon';
import { BranchDragService } from './branch-drag.service';

/** Menu que aparece onde uma branch foi solta sobre outra. Fica no shell, uma vez só. */
@Component({
  selector: 'app-branch-drop-menu',
  imports: [CdkContextMenuTrigger, CdkMenu, CdkMenuItem, Icon],
  styles: `
    :host {
      position: fixed;
      width: 0;
      height: 0;
    }
  `,
  template: `
    <span [cdkContextMenuTriggerFor]="menu"></span>

    <ng-template #menu>
      @if (drop(); as drop) {
        @let source = drop.source.name;
        @let target = drop.target.name;
        <div class="menu" cdkMenu>
          <span class="eyebrow menu__label">{{ source }} → {{ target }}</span>
          <button
            class="menu__item"
            cdkMenuItem
            (cdkMenuItemTriggered)="actions.mergeInto(source, target)"
          >
            <app-icon name="merge" [size]="14" /> Merge de {{ source }} em {{ target }}
          </button>
          @if (drop.source.kind === 'local') {
            <button
              class="menu__item"
              cdkMenuItem
              (cdkMenuItemTriggered)="actions.rebase(source, target)"
            >
              <app-icon name="branch" [size]="14" /> Rebase de {{ source }} sobre {{ target }}
            </button>
          }
          <div class="menu__separator"></div>
          @if (target === current()) {
            <span class="eyebrow menu__label">Reset de {{ target }} para {{ source }}</span>
            <button
              class="menu__item"
              cdkMenuItem
              (cdkMenuItemTriggered)="actions.reset(drop.source.sha, 'soft', source)"
            >
              Soft — mantém staged
            </button>
            <button
              class="menu__item"
              cdkMenuItem
              (cdkMenuItemTriggered)="actions.reset(drop.source.sha, 'mixed', source)"
            >
              Mixed — mantém no working tree
            </button>
            <button
              class="menu__item menu__item--danger"
              cdkMenuItem
              (cdkMenuItemTriggered)="actions.reset(drop.source.sha, 'hard', source)"
            >
              Hard — descarta alterações
            </button>
          } @else {
            <button
              class="menu__item menu__item--danger"
              cdkMenuItem
              (cdkMenuItemTriggered)="actions.moveBranch(target, source)"
            >
              <app-icon name="undo" [size]="14" /> Reset de {{ target }} para {{ source }}
            </button>
          }
        </div>
      }
    </ng-template>
  `,
})
export class BranchDropMenu {
  protected readonly actions = inject(GitActions);
  private readonly store = inject(RepositoryStore);
  private readonly drag = inject(BranchDragService);
  private readonly trigger = viewChild.required(CdkContextMenuTrigger);

  protected readonly drop = this.drag.drop;
  protected readonly current = computed(() => this.store.repo()?.currentBranch ?? null);

  constructor() {
    effect(() => {
      const drop = this.drop();
      if (!drop) return;
      untracked(() => this.trigger().open({ x: drop.x, y: drop.y }));
    });
  }
}
