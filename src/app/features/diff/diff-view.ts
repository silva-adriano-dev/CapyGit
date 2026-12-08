import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RepositoryStore } from '../../core/state/repository.store';
import { SyntaxHighlighter } from '../../shared/highlight/syntax-highlighter';
import { escapeHtml } from '../../shared/highlight/split-lines';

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
            @for (line of hunk.lines; track $index; let index = $index) {
              <div class="diff__line" [class]="'diff__line diff__line--' + line.kind">
                <span class="diff__number">{{ line.oldNumber }}</span>
                <span class="diff__number">{{ line.newNumber }}</span>
                <span class="diff__sign">{{ sign[line.kind] }}</span>
                <span class="diff__text" [innerHTML]="hunk.html[index]"></span>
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
  private readonly highlighter = inject(SyntaxHighlighter);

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
  /** Cada trecho é colorido de uma vez, para comentários e strings de várias linhas saírem certos. */
  protected readonly visibleHunks = computed(() => {
    this.highlighter.ready();
    const path = this.store.diffRequest()?.file.path ?? '';
    return this.limited().visible.map((hunk) => {
      const html = this.highlighter.lines(hunk.lines.map((line) => line.text).join('\n'), path);
      return {
        ...hunk,
        html: hunk.lines.map((line, index) =>
          line.kind === 'note' ? escapeHtml(line.text) : (html[index] ?? ''),
        ),
      };
    });
  });
  protected readonly truncated = computed(() => this.limited().truncated);
}
