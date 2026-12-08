import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RepositoryStore } from '../../core/state/repository.store';
import { Icon } from '../../shared/icon/icon';

const STATE_LABEL = {
  merging: 'Merge em andamento',
  rebasing: 'Rebase em andamento',
  'cherry-picking': 'Cherry-pick em andamento',
  reverting: 'Revert em andamento',
} as const;

/** Lista os conflitos (M1, M2). A resolução por blocos (M3–M5) chega na Fase 5. */
@Component({
  selector: 'app-conflicts-view',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
      padding: 10px 16px;
      overflow: auto;
      height: 100%;
    }

    .banner {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-bottom: 8px;
      color: var(--capy-danger);
      font-weight: 600;
    }

    ul {
      margin: 0 0 8px;
      padding-left: 22px;
    }

    p {
      margin: 0;
      color: var(--capy-text-muted);
    }
  `,
  template: `
    @if (stateLabel(); as label) {
      <div class="banner"><app-icon name="warning" [size]="15" /> {{ label }}</div>
    }
    @if (conflicts().length) {
      <ul>
        @for (file of conflicts(); track file.path) {
          <li class="mono">{{ file.path }}</li>
        }
      </ul>
      <p>
        Resolva os marcadores &lt;&lt;&lt;&lt;&lt;&lt;&lt; / &gt;&gt;&gt;&gt;&gt;&gt;&gt; no seu
        editor e marque cada arquivo como resolvido (✓) no painel de staging. Depois faça o commit
        para concluir.
      </p>
    } @else {
      <p>Nenhum conflito no momento.</p>
    }
  `,
})
export class ConflictsView {
  private readonly store = inject(RepositoryStore);
  protected readonly conflicts = computed(() => this.store.status()?.conflicted ?? []);
  protected readonly stateLabel = computed(() => {
    const state = this.store.repo()?.state;
    return state && state !== 'clean' ? STATE_LABEL[state] : null;
  });
}
