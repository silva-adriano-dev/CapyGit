import { CdkMenuItem } from '@angular/cdk/menu';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { GitActions } from '../../core/state/git-actions';
import { RepositoryStore } from '../../core/state/repository.store';
import { Icon } from '../../shared/icon/icon';

/**
 * Itens de menu com o que a branch atual pode fazer em relação à branch clicada:
 * merge, rebase e reset. Fica dentro do `cdkMenu` do clique direito, para os itens
 * encontrarem o menu pai.
 */
@Component({
  selector: 'app-branch-menu-actions',
  imports: [CdkMenuItem, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: contents;
    }
  `,
  template: `
    @if (current(); as current) {
      @if (name() !== current) {
        <div class="menu__separator"></div>
        <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="actions.merge(name())">
          <app-icon name="merge" [size]="14" /> Merge de {{ name() }} em {{ current }}
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.rebase(current, name())"
        >
          <app-icon name="branch" [size]="14" /> Rebase de {{ current }} sobre {{ name() }}
        </button>
        <span class="eyebrow menu__label">Reset de {{ current }} para {{ name() }}</span>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.reset(sha(), 'soft', name())"
        >
          Soft — mantém staged
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.reset(sha(), 'mixed', name())"
        >
          Mixed — mantém no working tree
        </button>
        <button
          class="menu__item menu__item--danger"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.reset(sha(), 'hard', name())"
        >
          Hard — descarta alterações
        </button>
      }
    }
  `,
})
export class BranchMenuActions {
  readonly name = input.required<string>();
  readonly sha = input.required<string>();

  protected readonly actions = inject(GitActions);
  private readonly store = inject(RepositoryStore);
  protected readonly current = computed(() => this.store.repo()?.currentBranch ?? null);
}
