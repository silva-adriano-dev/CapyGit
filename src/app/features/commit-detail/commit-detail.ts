import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { CommitDetail as Detail, FileChange } from '../../../../shared/types';
import { GitActions } from '../../core/state/git-actions';
import { RepositoryStore } from '../../core/state/repository.store';
import { BottomPanelStore } from '../../layout/bottom-panel/bottom-panel.store';
import { FileList } from '../../shared/file-list/file-list';
import { absoluteDate, avatarColor, initials, shortSha } from '../../shared/format/format';
import { Icon } from '../../shared/icon/icon';

/** Detalhes do commit selecionado (C3) e seus arquivos, que abrem o diff (C4). */
@Component({
  selector: 'app-commit-detail',
  imports: [FileList, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './commit-detail.scss',
  template: `
    @if (detail(); as commit) {
      <div class="detail">
        <div class="detail__sha">
          <span class="eyebrow">Commit</span>
          <button
            type="button"
            class="detail__hash mono"
            title="Copiar hash"
            (click)="actions.copy(commit.sha, 'Hash')"
          >
            {{ shortSha(commit.sha) }}
            <app-icon name="copy" [size]="12" />
          </button>
          @for (parent of commit.parents; track parent) {
            <button
              type="button"
              class="detail__parent mono"
              [title]="'Pai: ' + parent"
              (click)="selectCommit(parent)"
            >
              ← {{ shortSha(parent) }}
            </button>
          }
        </div>

        <h2 class="detail__subject">{{ commit.subject }}</h2>
        @if (commit.body) {
          <p class="detail__body">{{ commit.body }}</p>
        }

        <div class="detail__person">
          <span class="avatar avatar--large" [style.background]="avatarColor(commit.authorEmail)">
            {{ initials(commit.authorName) }}
          </span>
          <div>
            <strong>{{ commit.authorName }}</strong>
            <span class="detail__muted">{{ commit.authorEmail }}</span>
            <span class="detail__muted">criado em {{ absoluteDate(commit.authorDate) }}</span>
            @if (committerDiffers(commit)) {
              <span class="detail__muted"
                >commitado por {{ commit.committerName }} em
                {{ absoluteDate(commit.commitDate) }}</span
              >
            }
          </div>
        </div>

        <div class="detail__files-header">
          <span class="eyebrow"
            >{{ commit.files.length }}
            {{ commit.files.length === 1 ? 'arquivo' : 'arquivos' }}</span
          >
          @if (commit.parents.length > 1) {
            <span class="detail__muted">comparado ao primeiro pai</span>
          }
        </div>
        <app-file-list
          [files]="commit.files"
          [activePath]="activePath()"
          (opened)="openDiff(commit, $event)"
        />
      </div>
    } @else {
      <div class="empty-state detail__loading">
        <p>Carregando commit…</p>
      </div>
    }
  `,
})
export class CommitDetail {
  private readonly store = inject(RepositoryStore);
  private readonly bottomPanel = inject(BottomPanelStore);
  protected readonly actions = inject(GitActions);

  protected readonly detail = this.store.detail;
  protected readonly activePath = computed(() => this.store.diffRequest()?.file.path ?? null);
  protected readonly shortSha = shortSha;
  protected readonly absoluteDate = absoluteDate;
  protected readonly initials = initials;
  protected readonly avatarColor = avatarColor;

  protected committerDiffers(commit: Detail): boolean {
    return commit.committerEmail !== commit.authorEmail || commit.commitDate !== commit.authorDate;
  }

  protected selectCommit(sha: string): void {
    void this.store.select({ kind: 'commit', sha });
  }

  protected openDiff(commit: Detail, file: FileChange): void {
    this.bottomPanel.show('diff');
    void this.store.openDiff({ target: { kind: 'commit', sha: commit.sha }, file });
  }
}
