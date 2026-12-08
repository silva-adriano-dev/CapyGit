import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import type { DiffTarget, FileContent } from '../../../../shared/types';
import { GitActions } from '../../core/state/git-actions';
import { DiffRequest, RepositoryStore } from '../../core/state/repository.store';
import { DialogService } from '../../shared/dialog/dialog.service';
import { SyntaxHighlighter } from '../../shared/highlight/syntax-highlighter';
import { shortSha } from '../../shared/format/format';
import { Icon } from '../../shared/icon/icon';
import { IconName } from '../../shared/icon/icons';
import { DiffView } from '../diff/diff-view';
import { FileEditor } from './file-editor';

export type ViewMode = 'diff' | 'file' | 'edit';

const MODES: readonly { id: ViewMode; label: string; icon: IconName }[] = [
  { id: 'diff', label: 'Diff', icon: 'file-diff' },
  { id: 'file', label: 'Arquivo', icon: 'eye' },
  { id: 'edit', label: 'Editar', icon: 'pencil' },
];
const MAX_RENDERED_LINES = 5_000;

/**
 * Abre um arquivo por cima da árvore de commits: diff, arquivo inteiro naquela versão ou
 * edição do arquivo na working tree.
 */
@Component({
  selector: 'app-file-viewer',
  imports: [DiffView, FileEditor, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './file-viewer.scss',
  host: { '(keydown.escape)': 'close()' },
  template: `
    @if (request(); as request) {
      <header class="viewer__header">
        <button type="button" class="icon-button" title="Voltar à árvore (Esc)" (click)="close()">
          <app-icon name="back" [size]="16" />
        </button>
        <app-icon class="viewer__file-icon" name="file" [size]="14" />
        <span class="viewer__path" [title]="request.file.path">
          @if (request.file.oldPath) {
            <span class="viewer__old">{{ request.file.oldPath }} →</span>
          }
          {{ request.file.path }}
        </span>
        <span class="viewer__source">{{ source() }}</span>
        @if (store.parsedDiff(); as diff) {
          <span class="viewer__stat viewer__stat--added">+{{ diff.additions }}</span>
          <span class="viewer__stat viewer__stat--removed">−{{ diff.deletions }}</span>
        }

        <span class="viewer__spacer"></span>

        @if (mode() === 'edit') {
          @if (dirty()) {
            <span class="viewer__dirty">● Não salvo</span>
          }
          <button
            type="button"
            class="button button--small"
            [disabled]="!dirty()"
            (click)="discardEdits()"
          >
            Descartar
          </button>
          <button
            type="button"
            class="button button--small button--primary"
            title="Salvar (Ctrl+S)"
            [disabled]="!dirty() || saving()"
            (click)="saveEdits()"
          >
            <app-icon name="save" [size]="13" /> Salvar
          </button>
        }

        <div class="viewer__modes" role="tablist" aria-label="Modo de visualização">
          @for (option of modes; track option.id) {
            <button
              type="button"
              role="tab"
              class="viewer__mode"
              [attr.aria-selected]="mode() === option.id"
              [disabled]="option.id === 'edit' && !canEdit()"
              [title]="option.id === 'edit' && !canEdit() ? editUnavailable() : option.label"
              (click)="changeMode(option.id)"
            >
              <app-icon [name]="option.icon" [size]="13" />
              {{ option.label }}
            </button>
          }
        </div>
        <button type="button" class="icon-button" title="Fechar (Esc)" (click)="close()">
          <app-icon name="close" [size]="15" />
        </button>
      </header>

      @switch (mode()) {
        @case ('diff') {
          <app-diff-view />
        }
        @case ('file') {
          @switch (content()?.kind) {
            @case ('text') {
              <div class="viewer__file mono">
                @for (line of fileLines(); track $index) {
                  <div
                    class="viewer__line"
                    [class.viewer__line--changed]="changedLines().has($index + 1)"
                  >
                    <span class="viewer__number">{{ $index + 1 }}</span>
                    <span class="viewer__text" [innerHTML]="line"></span>
                  </div>
                }
                @if (fileTruncated()) {
                  <p class="viewer__message">
                    Arquivo grande: mostrando as primeiras {{ maxLines }} linhas.
                  </p>
                }
              </div>
            }
            @default {
              <p class="viewer__message">{{ contentMessage() }}</p>
            }
          }
        }
        @case ('edit') {
          @if (content()?.kind === 'text') {
            @if (request.target.kind === 'commit') {
              <p class="viewer__notice">
                Editando a versão atual do arquivo no disco, não a deste commit.
              </p>
            }
            <app-file-editor [(value)]="draft" [path]="request.file.path" (save)="saveEdits()" />
          } @else {
            <p class="viewer__message">{{ contentMessage() }}</p>
          }
        }
      }
    }
  `,
})
export class FileViewer {
  protected readonly store = inject(RepositoryStore);
  private readonly actions = inject(GitActions);
  private readonly dialogs = inject(DialogService);
  private readonly highlighter = inject(SyntaxHighlighter);

  protected readonly modes = MODES;
  protected readonly maxLines = MAX_RENDERED_LINES;
  protected readonly request = this.store.diffRequest;

  /** Cada arquivo novo abre no diff. */
  protected readonly mode = linkedSignal<DiffRequest | null, ViewMode>({
    source: this.request,
    computation: () => 'diff',
  });
  protected readonly content = signal<FileContent | null>(null);
  protected readonly draft = signal('');
  private readonly original = signal('');
  protected readonly saving = signal(false);
  protected readonly dirty = computed(
    () =>
      this.mode() === 'edit' && this.content()?.kind === 'text' && this.draft() !== this.original(),
  );

  /**
   * Editar sempre mexe no arquivo em disco. Aberto a partir de um commit, edita a versão
   * atual dele; só fica bloqueado quando a alteração local é justamente apagar o arquivo.
   */
  protected readonly canEdit = computed(() => {
    const request = this.request();
    return !!request && (request.target.kind === 'commit' || request.file.status !== 'deleted');
  });
  protected readonly editUnavailable = computed(() => 'O arquivo foi apagado na working tree');

  protected readonly source = computed(() => {
    const target = this.request()?.target;
    if (!target) return '';
    if (this.mode() === 'edit') return 'working tree';
    if (target.kind === 'commit') return `commit ${shortSha(target.sha)}`;
    return target.staged ? 'preparado' : 'working tree';
  });

  /** Linhas adicionadas pelo diff, para destacar no arquivo inteiro. */
  protected readonly changedLines = computed(() => {
    const lines = new Set<number>();
    for (const hunk of this.store.parsedDiff()?.hunks ?? [])
      for (const line of hunk.lines)
        if (line.kind === 'added' && line.newNumber !== null) lines.add(line.newNumber);
    return lines;
  });

  private readonly allLines = computed(() => {
    const content = this.content();
    if (content?.kind !== 'text') return [];
    const lines = content.content.split('\n');
    if (lines.at(-1) === '') lines.pop();
    return lines;
  });
  /** HTML colorido de cada linha exibida. */
  protected readonly fileLines = computed(() => {
    this.highlighter.ready();
    const shown = this.allLines().slice(0, MAX_RENDERED_LINES).join('\n');
    return this.highlighter.lines(shown, this.request()?.file.path ?? '');
  });
  protected readonly fileTruncated = computed(() => this.allLines().length > MAX_RENDERED_LINES);

  protected readonly contentMessage = computed(() => {
    const content = this.content();
    switch (content?.kind) {
      case undefined:
        return 'Carregando arquivo…';
      case 'binary':
        return 'Arquivo binário — não dá para mostrar nem editar como texto.';
      case 'tooLarge':
        return `Arquivo grande demais (${(content.size / 1024 / 1024).toFixed(1)} MB) para abrir aqui.`;
      case 'missing':
        return this.request()?.target.kind === 'commit' && this.mode() !== 'edit'
          ? 'O arquivo foi apagado neste commit.'
          : 'O arquivo não existe mais na working tree.';
      default:
        return '';
    }
  });

  private loadToken = 0;

  constructor() {
    this.store.setLeaveGuard(() => this.confirmLeave());
    inject(DestroyRef).onDestroy(() => this.store.setLeaveGuard(null));

    // Recarrega o conteúdo ao trocar de arquivo ou de modo e quando a working tree muda
    // (o diff recarregado avisa). Edições em andamento nunca são sobrescritas.
    effect(() => {
      const request = this.request();
      const mode = this.mode();
      this.store.diff();
      if (!request || mode === 'diff') return;
      if (untracked(() => this.dirty())) return;
      void this.load(request, mode === 'edit' ? editTarget(request) : request.target);
    });
  }

  protected async changeMode(mode: ViewMode): Promise<void> {
    if (mode === this.mode()) return;
    if (this.dirty() && !(await this.confirmDiscard())) return;
    this.mode.set(mode);
  }

  protected close(): void {
    void this.store.closeDiff();
  }

  protected discardEdits(): void {
    this.draft.set(this.original());
  }

  protected async saveEdits(): Promise<void> {
    const request = this.request();
    if (!request || !this.dirty() || this.saving()) return;
    const content = this.draft();
    this.saving.set(true);
    const saved = await this.actions.saveFile(request.file.path, content);
    this.saving.set(false);
    if (saved) this.original.set(content);
  }

  private async load(request: DiffRequest, target: DiffTarget): Promise<void> {
    const token = ++this.loadToken;
    const content = await this.store.readFile({ ...request, target }).catch(() => null);
    if (token !== this.loadToken) return;
    this.content.set(content ?? { kind: 'missing' });
    if (content?.kind === 'text') {
      this.original.set(content.content);
      this.draft.set(content.content);
    }
  }

  private confirmLeave(): Promise<boolean> {
    return this.dirty() ? this.confirmDiscard() : Promise.resolve(true);
  }

  private confirmDiscard(): Promise<boolean> {
    return this.dialogs.confirm({
      title: 'Descartar edições?',
      message: `As alterações em ${this.request()?.file.path ?? 'arquivo'} ainda não foram salvas.`,
      confirmLabel: 'Descartar',
      danger: true,
    });
  }
}

/** A edição é sempre do arquivo em disco, mesmo quando o diff aberto é o da versão preparada. */
function editTarget(request: DiffRequest): DiffTarget {
  return { kind: 'working', staged: false, untracked: request.file.status === 'untracked' };
}
