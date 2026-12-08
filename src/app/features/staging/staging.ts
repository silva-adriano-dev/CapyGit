import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { FileChange } from '../../../../shared/types';
import { GitActions } from '../../core/state/git-actions';
import { RepositoryStore } from '../../core/state/repository.store';
import { BottomPanelStore } from '../../layout/bottom-panel/bottom-panel.store';
import { FileList } from '../../shared/file-list/file-list';
import { Icon } from '../../shared/icon/icon';

const SUMMARY_SOFT_LIMIT = 72;

/** Área de staging (S1, S2, S5) e formulário de commit/amend (C1, C2). */
@Component({
  selector: 'app-staging',
  imports: [FileList, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './staging.scss',
  template: `
    <div class="staging__lists">
      @if (status()?.conflicted?.length) {
        <section class="staging__section staging__section--conflict">
          <header>
            <app-icon name="warning" [size]="14" />
            <span class="eyebrow">Em conflito ({{ status()!.conflicted.length }})</span>
          </header>
          <app-file-list
            [files]="status()!.conflicted"
            [activePath]="activePath()"
            [actionTemplate]="stageAction"
            (opened)="openDiff($event, false)"
          />
        </section>
      }

      <section class="staging__section">
        <header>
          <span class="eyebrow">Não preparadas ({{ unstaged().length }})</span>
          <button
            type="button"
            class="button button--small"
            [disabled]="!unstaged().length || actions.isBusy()"
            (click)="actions.stage(unstaged())"
          >
            Preparar tudo
          </button>
        </header>
        @if (unstaged().length) {
          <app-file-list
            [files]="unstaged()"
            [activePath]="activePath()"
            [actionTemplate]="unstagedActions"
            (opened)="openDiff($event, false)"
          />
        } @else {
          <p class="staging__empty">Nada pendente.</p>
        }
      </section>

      <section class="staging__section">
        <header>
          <span class="eyebrow">Preparadas ({{ staged().length }})</span>
          <button
            type="button"
            class="button button--small"
            [disabled]="!staged().length || actions.isBusy()"
            (click)="actions.unstage(staged())"
          >
            Remover tudo
          </button>
        </header>
        @if (staged().length) {
          <app-file-list
            [files]="staged()"
            [activePath]="activePath()"
            [actionTemplate]="stagedActions"
            (opened)="openDiff($event, true)"
          />
        } @else {
          <p class="staging__empty">Prepare arquivos para incluí-los no commit.</p>
        }
      </section>
    </div>

    <form class="staging__commit" (submit)="commit($event)">
      <div class="staging__summary">
        <input
          class="field__input"
          placeholder="Resumo do commit"
          aria-label="Resumo do commit"
          [value]="summary()"
          (input)="summary.set($any($event.target).value)"
        />
        <span
          class="staging__counter"
          [class.staging__counter--over]="summary().length > summaryLimit"
        >
          {{ summary().length }}
        </span>
      </div>
      <textarea
        class="field__input"
        rows="3"
        placeholder="Descrição (opcional)"
        aria-label="Descrição do commit"
        [value]="description()"
        (input)="description.set($any($event.target).value)"
      ></textarea>
      <label class="staging__amend">
        <input
          type="checkbox"
          [checked]="amend()"
          [disabled]="!hasHead()"
          (change)="toggleAmend($any($event.target).checked)"
        />
        Corrigir o último commit (amend)
      </label>
      <button type="submit" class="button button--primary" [disabled]="!canCommit()">
        {{ commitLabel() }}
      </button>
    </form>

    <ng-template #stageAction let-file>
      <button
        type="button"
        class="icon-button icon-button--small"
        title="Marcar como resolvido (preparar)"
        (click)="actions.stage([file])"
      >
        <app-icon name="check" [size]="14" />
      </button>
    </ng-template>
    <ng-template #unstagedActions let-file>
      <button
        type="button"
        class="icon-button icon-button--small"
        title="Descartar alterações"
        (click)="actions.discard([file])"
      >
        <app-icon name="discard" [size]="14" />
      </button>
      <button
        type="button"
        class="icon-button icon-button--small"
        title="Preparar"
        (click)="actions.stage([file])"
      >
        <app-icon name="plus" [size]="14" />
      </button>
    </ng-template>
    <ng-template #stagedActions let-file>
      <button
        type="button"
        class="icon-button icon-button--small"
        title="Remover do stage"
        (click)="actions.unstage([file])"
      >
        <app-icon name="minus" [size]="14" />
      </button>
    </ng-template>
  `,
})
export class Staging {
  private readonly store = inject(RepositoryStore);
  private readonly bottomPanel = inject(BottomPanelStore);
  protected readonly actions = inject(GitActions);

  protected readonly summaryLimit = SUMMARY_SOFT_LIMIT;
  protected readonly status = this.store.status;
  protected readonly staged = computed(() => this.status()?.staged ?? []);
  protected readonly unstaged = computed(() => this.status()?.unstaged ?? []);
  protected readonly hasHead = computed(() => this.store.repo()?.headSha != null);
  protected readonly activePath = computed(() => this.store.diffRequest()?.file.path ?? null);

  protected readonly summary = signal('');
  protected readonly description = signal('');
  protected readonly amend = signal(false);

  protected readonly canCommit = computed(
    () =>
      !this.actions.isBusy() &&
      this.summary().trim().length > 0 &&
      (this.staged().length > 0 || this.amend()) &&
      !this.status()?.conflicted.length,
  );
  protected readonly commitLabel = computed(() => {
    if (this.amend()) return 'Corrigir último commit';
    const count = this.staged().length;
    return count ? `Commit de ${count} ${count === 1 ? 'arquivo' : 'arquivos'}` : 'Commit';
  });

  protected openDiff(file: FileChange, staged: boolean): void {
    this.bottomPanel.show('diff');
    void this.store.openDiff({
      target: { kind: 'working', staged, untracked: file.status === 'untracked' },
      file,
    });
  }

  /** Ao ligar o amend, a mensagem do último commit vem preenchida para edição. */
  protected async toggleAmend(checked: boolean): Promise<void> {
    this.amend.set(checked);
    if (!checked || this.summary().trim()) return;
    const last = await this.actions.lastCommitMessage();
    if (last && this.amend()) {
      this.summary.set(last.summary);
      this.description.set(last.description);
    }
  }

  protected async commit(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.canCommit()) return;
    const done = await this.actions.commit(
      { summary: this.summary().trim(), description: this.description().trim() },
      this.amend(),
    );
    if (!done) return;
    this.summary.set('');
    this.description.set('');
    this.amend.set(false);
  }
}
