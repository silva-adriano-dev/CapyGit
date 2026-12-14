import { Component, computed, inject } from '@angular/core';
import { RepositoryStore } from '../../core/state/repository.store';
import { CommitDetail } from '../../features/commit-detail/commit-detail';
import { Staging } from '../../features/staging/staging';
import { Icon } from '../../shared/icon/icon';

@Component({
  selector: 'app-details-panel',
  imports: [CommitDetail, Icon, Staging],
  host: { role: 'complementary', 'aria-label': 'Detalhes' },
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 0;
      background: var(--capy-surface);
    }

    header {
      display: flex;
      flex: none;
      align-items: center;
      height: 30px;
      padding: 0 14px;
      border-bottom: 1px solid var(--capy-border);
    }

    .content {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-height: 0;

      > * {
        flex: 1;
      }
    }

    .empty-state {
      align-content: center;
    }
  `,
  template: `
    <header>
      <span class="eyebrow">{{ title() }}</span>
    </header>
    <div class="content">
      @switch (mode()) {
        @case ('wip') {
          <app-staging />
        }
        @case ('commit') {
          <app-commit-detail />
        }
        @default {
          <div class="empty-state">
            <app-icon name="pointer" [size]="26" />
            <p>{{ hint() }}</p>
          </div>
        }
      }
    </div>
  `,
})
export class DetailsPanel {
  private readonly store = inject(RepositoryStore);

  /** Sem seleção mas com alterações pendentes, já mostra o staging: é o que mais se usa. */
  protected readonly mode = computed(() => {
    const selection = this.store.selection();
    if (selection) return selection.kind;
    if (this.store.repo() && (this.store.changeCount() > 0 || this.store.commits().length === 0))
      return 'wip';
    return 'none';
  });
  protected readonly title = computed(() =>
    this.mode() === 'wip'
      ? 'Alterações'
      : this.mode() === 'commit'
        ? this.store.selectedStash()
          ? 'Stash'
          : 'Commit'
        : 'Detalhes',
  );
  protected readonly hint = computed(() =>
    this.store.repo()
      ? 'Selecione um commit para ver os detalhes. Não há alterações pendentes.'
      : 'Abra um repositório para ver commits e alterações.',
  );
}
