import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { parseUnifiedDiff } from '../../../../shared/git/diff';
import { RepositoryStore } from '../../core/state/repository.store';
import { shortSha } from '../../shared/format/format';
import { Icon } from '../../shared/icon/icon';

const MAX_RENDERED_LINES = 4_000;

/** Diff de um arquivo, em linha (C4). O editor lado a lado com Monaco entra numa próxima etapa. */
@Component({
  selector: 'app-diff-view',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './diff-view.scss',
  template: `
    @if (request(); as request) {
      <header class="diff__header">
        <app-icon name="file" [size]="14" />
        <span class="diff__path">
          @if (request.file.oldPath) {
            <span class="diff__old">{{ request.file.oldPath }} →</span>
          }
          {{ request.file.path }}
        </span>
        <span class="diff__source">{{ source() }}</span>
        @if (parsed(); as diff) {
          <span class="diff__stat diff__stat--added">+{{ diff.additions }}</span>
          <span class="diff__stat diff__stat--removed">−{{ diff.deletions }}</span>
        }
      </header>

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
    } @else {
      <p class="diff__message">Selecione um arquivo no painel à direita para ver as alterações.</p>
    }
  `,
})
export class DiffView {
  private readonly store = inject(RepositoryStore);

  protected readonly maxLines = MAX_RENDERED_LINES;
  protected readonly sign = { context: ' ', added: '+', removed: '−', note: '' };
  protected readonly request = this.store.diffRequest;
  protected readonly parsed = computed(() => {
    const patch = this.store.diff();
    return patch === null ? null : parseUnifiedDiff(patch);
  });
  protected readonly source = computed(() => {
    const target = this.request()?.target;
    if (!target) return '';
    if (target.kind === 'commit') return `commit ${shortSha(target.sha)}`;
    return target.staged ? 'preparado' : 'working tree';
  });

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
