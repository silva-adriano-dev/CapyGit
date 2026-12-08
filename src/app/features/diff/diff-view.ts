import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RepositoryStore } from '../../core/state/repository.store';

const MAX_RENDERED_LINES = 4_000;

/** Corpo do diff de um arquivo, em linha (C4), exibido dentro do visualizador de arquivo. */
@Component({
  selector: 'app-diff-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './diff-view.scss',
  template: `
    @if (parsed(); as diff) {
      @if (diff.binary) {
        <p class="diff__message">Arquivo binário — sem diff de texto.</p>
      } @else if (!diff.hunks.length) {
        <p class="diff__message">Sem diferenças de conteúdo (só permissões ou renomeação).</p>
      } @else {
        <div class="diff__body mono">
          @for (hunk of visibleHunks(); track $index) {
            <div class="diff__hunk">{{ hunk.header }}</div>
            @for (line of hunk.lines; track $index) {
              <div class="diff__line" [class]="'diff__line diff__line--' + line.kind">
                <span class="diff__number">{{ line.oldNumber }}</span>
                <span class="diff__number">{{ line.newNumber }}</span>
                <span class="diff__sign">{{ sign[line.kind] }}</span>
                <span class="diff__text">{{ line.text }}</span>
              </div>
            }
          }
          @if (truncated()) {
            <p class="diff__message">
              Diff muito grande: mostrando as primeiras {{ maxLines }} linhas.
            </p>
          }
        </div>
      }
    } @else {
      <p class="diff__message">Carregando diff…</p>
    }
  `,
})
export class DiffView {
  private readonly store = inject(RepositoryStore);

  protected readonly maxLines = MAX_RENDERED_LINES;
  protected readonly sign = { context: ' ', added: '+', removed: '−', note: '' };
  protected readonly parsed = this.store.parsedDiff;

  private readonly limited = computed(() => {
    const hunks = this.parsed()?.hunks ?? [];
    let budget = MAX_RENDERED_LINES;
    const visible = [];
    for (const hunk of hunks) {
      if (budget <= 0) break;
      visible.push(
        hunk.lines.length <= budget ? hunk : { ...hunk, lines: hunk.lines.slice(0, budget) },
      );
      budget -= hunk.lines.length;
    }
    return { visible, truncated: budget < 0 || visible.length < hunks.length };
  });
  protected readonly visibleHunks = computed(() => this.limited().visible);
  protected readonly truncated = computed(() => this.limited().truncated);
}
