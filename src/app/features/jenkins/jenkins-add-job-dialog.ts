import { Component, computed, inject, signal } from '@angular/core';
import { DialogRef } from '@angular/cdk/dialog';
import { errorMessage } from '../../core/api/capygit-api';
import { RepositoryStore } from '../../core/state/repository.store';
import { JenkinsStore } from './jenkins.store';

const MAIN_BRANCHES = ['master', 'main', 'develop', 'develop-teste'];

/** Liga à mão um job do Jenkins a uma branch remota do repositório. */
@Component({
  selector: 'app-jenkins-add-job-dialog',
  styles: `
    .hint {
      margin: 0;
      color: var(--capy-text-faint);
      font-size: 11px;
      line-height: 1.45;
    }

    .error {
      margin: 0;
      white-space: pre-line;
      padding: 8px 10px;
      color: var(--capy-danger);
      font-size: 11.5px;
      background: var(--capy-danger-soft);
      border-radius: var(--capy-radius);
    }

    .branches {
      max-height: 168px;
      margin: 0;
      padding: 4px;
      overflow: auto;
      list-style: none;
      background: var(--capy-bg);
      border: 1px solid var(--capy-border-strong);
      border-radius: var(--capy-radius);
    }

    .branch {
      display: block;
      width: 100%;
      height: 26px;
      padding: 0 8px;
      overflow: hidden;
      color: var(--capy-text);
      font: inherit;
      font-family: var(--capy-font-mono);
      font-size: 12px;
      text-align: left;
      text-overflow: ellipsis;
      white-space: nowrap;
      background: none;
      border: 0;
      border-radius: 4px;
      cursor: pointer;

      &:hover {
        background: var(--capy-hover);
      }

      &[aria-selected='true'] {
        color: var(--capy-on-accent);
        font-weight: 600;
        background: var(--capy-accent);
      }
    }

    .none {
      padding: 6px 8px;
      color: var(--capy-text-faint);
      font-size: 11.5px;
    }
  `,
  template: `
    <form class="dialog" aria-labelledby="add-job-title" (submit)="add($event)">
      <h2 id="add-job-title" class="dialog__title">Adicionar job do Jenkins</h2>
      <div class="field">
        <label class="field__label" for="branch-search">
          Branch remota
          @if (branch()) {
            · <strong>{{ branch() }}</strong>
          }
        </label>
        <input
          id="branch-search"
          class="field__input"
          type="search"
          placeholder="Pesquisar branch…"
          autocomplete="off"
          [value]="query()"
          (input)="query.set($any($event.target).value)"
          (keydown.enter)="pickFirst($event)"
          cdkFocusInitial
        />
        <ul class="branches" role="listbox" aria-label="Branches remotas">
          @for (name of filtered(); track name) {
            <li>
              <button
                type="button"
                class="branch"
                role="option"
                [attr.aria-selected]="name === branch()"
                [title]="name"
                (click)="branch.set(name); error.set(null)"
              >
                {{ name }}
              </button>
            </li>
          } @empty {
            <li class="none">Nenhuma branch remota com "{{ query() }}"</li>
          }
        </ul>
      </div>
      <label class="field">
        <span class="field__label">
          Nome do job no Jenkins
          @if (count() > 1) {
            · <strong>{{ count() }} jobs</strong>
          }
        </span>
        <input
          class="field__input mono"
          placeholder="pasta/nome-do-job, outro-job, …"
          [value]="job()"
          (input)="job.set($any($event.target).value); error.set(null)"
        />
      </label>
      <p class="hint">
        Use o nome como aparece no painel do Jenkins, com as pastas separadas por "/", ou cole o
        link da página do job. Para adicionar vários de uma vez, separe por vírgula.
      </p>
      @if (added(); as added) {
        <p class="hint" role="status">{{ added }}</p>
      }
      @if (error(); as error) {
        <p class="error" role="alert">{{ error }}</p>
      }
      <div class="dialog__actions">
        <button type="button" class="button" (click)="ref.close()">Cancelar</button>
        <button type="submit" class="button button--primary" [disabled]="!valid() || busy()">
          {{ busy() ? 'Verificando…' : 'Adicionar' }}
        </button>
      </div>
    </form>
  `,
})
export class JenkinsAddJobDialog {
  protected readonly ref = inject(DialogRef);
  private readonly jenkins = inject(JenkinsStore);
  private readonly repository = inject(RepositoryStore);

  /** Branches remotas sem o prefixo do remoto, principais primeiro. */
  protected readonly branches = computed(() => {
    const names = new Set(
      this.repository
        .remoteBranches()
        .map((branch) =>
          branch.remote ? branch.name.slice(branch.remote.length + 1) : branch.name,
        )
        .filter((name) => name && name !== 'HEAD'),
    );
    const rank = (name: string) => {
      const index = MAIN_BRANCHES.indexOf(name);
      return index === -1 ? MAIN_BRANCHES.length : index;
    };
    return [...names].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  });

  protected readonly branch = signal(this.initialBranch());
  protected readonly job = signal('');
  protected readonly query = signal('');
  protected readonly filtered = computed(() => {
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    return this.branches().filter((name) =>
      words.every((word) => name.toLowerCase().includes(word)),
    );
  });
  protected readonly error = signal<string | null>(null);
  /** Quando só parte entrou: diz quais foram adicionados, e o campo fica com os recusados. */
  protected readonly added = signal<string | null>(null);
  protected readonly count = computed(
    () =>
      this.job()
        .split(/[,;\n]/)
        .filter((part) => part.trim()).length,
  );
  protected readonly busy = signal(false);
  protected readonly valid = computed(() => !!this.branch() && !!this.job().trim());

  private initialBranch(): string {
    const current = this.repository.repo()?.currentBranch;
    const branches = this.branches();
    return current && branches.includes(current) ? current : (branches[0] ?? '');
  }

  /** Enter na busca escolhe a primeira branch encontrada, sem enviar o formulário. */
  protected pickFirst(event: Event): void {
    event.preventDefault();
    const first = this.filtered()[0];
    if (first) this.branch.set(first);
  }

  protected async add(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.valid() || this.busy()) return;
    this.busy.set(true);
    try {
      const result = await this.jenkins.addJob(this.job(), this.branch());
      if (!result.failed.length) {
        this.ref.close();
        return;
      }
      this.added.set(
        result.added.length
          ? `Adicionado${result.added.length > 1 ? 's' : ''}: ${result.added.join(', ')}.`
          : null,
      );
      this.job.set(result.failed.map((item) => item.job).join(', '));
      this.error.set(result.failed.map((item) => item.message).join('\n'));
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
