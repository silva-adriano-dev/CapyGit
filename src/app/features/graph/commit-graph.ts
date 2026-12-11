import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  CdkFixedSizeVirtualScroll,
  CdkVirtualForOf,
  CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import { CdkContextMenuTrigger, CdkMenu, CdkMenuItem } from '@angular/cdk/menu';
import type { GraphRow } from '../../../../shared/git/graph';
import type { Commit } from '../../../../shared/types';
import { GitActions } from '../../core/state/git-actions';
import { RepositoryStore } from '../../core/state/repository.store';
import {
  absoluteDate,
  avatarColor,
  initials,
  relativeDate,
  shortSha,
} from '../../shared/format/format';
import { Icon } from '../../shared/icon/icon';
import { GraphCell } from './graph-cell';
import { GraphColumnId, GraphColumnsStore } from './graph-columns.store';
import { graphWidth, laneColor, ROW_HEIGHT } from './graph-geometry';
import { RefChips } from './ref-chips';

type GraphItem =
  | { readonly kind: 'wip'; readonly key: string }
  | {
      readonly kind: 'commit';
      readonly key: string;
      readonly commit: Commit;
      readonly row: GraphRow;
    };

const MIN_GRAPH_WIDTH = 56;
const MAX_GRAPH_WIDTH = 280;
const LOAD_MORE_THRESHOLD = 80;

/** Gráfico de commits com rolagem virtual (G1, G2, G4, G5, G6, G8). */
@Component({
  selector: 'app-commit-graph',
  imports: [
    CdkContextMenuTrigger,
    CdkFixedSizeVirtualScroll,
    CdkMenu,
    CdkMenuItem,
    CdkVirtualForOf,
    CdkVirtualScrollViewport,
    GraphCell,
    Icon,
    RefChips,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './commit-graph.scss',
  host: {
    '[style.--graph-width.px]': 'graphColumnWidth()',
    '[style.--col-refs.px]': 'columns.refs()',
    '[style.--col-message.px]': 'columns.message()',
    '[style.--col-author.px]': 'columns.author()',
    '[style.--col-date.px]': 'columns.date()',
    '[style.--graph-min-width.px]': 'minWidth()',
    '[class.graph--resizing]': 'resizing()',
  },
  template: `
    <div class="graph__header-track" #headerTrack>
      <div class="graph-columns graph__header" role="row">
        @for (column of headerColumns; track column.id) {
          <span class="eyebrow graph__heading" role="columnheader">
            <span class="graph__ellipsis">{{ column.label }}</span>
            <span
              class="graph__resizer"
              role="separator"
              aria-orientation="vertical"
              [attr.aria-label]="'Largura da coluna ' + column.label"
              title="Arraste para mudar a largura · duplo clique volta ao padrão"
              (pointerdown)="startResize($event, column.id)"
              (dblclick)="columns.reset(column.id)"
            ></span>
          </span>
        }
      </div>
    </div>

    <cdk-virtual-scroll-viewport
      class="graph__viewport"
      [itemSize]="rowHeight"
      [minBufferPx]="600"
      [maxBufferPx]="1200"
      tabindex="0"
      role="grid"
      aria-label="Histórico de commits"
      (scrolledIndexChange)="onScrolled($event)"
      (scroll)="syncHeader()"
      (keydown)="onKeydown($event)"
    >
      <div
        *cdkVirtualFor="let item of items(); trackBy: trackItem"
        class="graph-columns graph__row"
        role="row"
        [class.graph__row--selected]="isSelected(item)"
        [class.graph__row--wip]="item.kind === 'wip'"
        [attr.aria-selected]="isSelected(item)"
        tabindex="-1"
        (click)="select(item)"
        (keydown.enter)="select(item)"
        [cdkContextMenuTriggerFor]="item.kind === 'commit' ? commitMenu : null"
        [cdkContextMenuTriggerData]="item.kind === 'commit' ? { $implicit: item.commit } : {}"
        (contextmenu)="noteMenuRef($event)"
        [style.--row-lane]="laneOf(item)"
      >
        @if (item.kind === 'commit') {
          @let hasRefs = hasVisibleRefs(item.commit);
          <app-ref-chips
            class="graph__refs"
            [class.graph__refs--linked]="hasRefs"
            [refs]="item.commit.refs"
            [sha]="item.commit.sha"
          />
          <app-graph-cell
            [row]="item.row"
            [width]="graphColumnWidth()"
            [initials]="initials(item.commit.authorName)"
            [avatarColor]="avatarColor(item.commit.authorEmail)"
            [hasRefs]="hasRefs"
            [headLink]="store.changeCount() > 0"
          />
          <span class="graph__message" [title]="item.commit.subject">{{
            item.commit.subject
          }}</span>
          <span
            class="graph__author"
            [title]="item.commit.authorName + ' <' + item.commit.authorEmail + '>'"
          >
            <span class="avatar" [style.background]="avatarColor(item.commit.authorEmail)">
              {{ initials(item.commit.authorName) }}
            </span>
            <span class="graph__ellipsis">{{ item.commit.authorName }}</span>
          </span>
          <span class="graph__date" [title]="absoluteDate(item.commit.authorDate)">
            {{ relativeDate(item.commit.authorDate) }}
          </span>
        } @else {
          <span class="graph__refs"></span>
          <app-graph-cell
            [width]="graphColumnWidth()"
            [wipColumn]="wipColumn()"
            [wipColor]="wipColor()"
            [wipLinksDown]="headIndex() >= 0"
          />
          <span class="graph__message graph__message--wip">
            <app-icon name="file" [size]="13" />
            WIP · {{ store.changeCount() }}
            {{ store.changeCount() === 1 ? 'alteração' : 'alterações' }}
          </span>
          <span></span>
          <span></span>
        }
      </div>
    </cdk-virtual-scroll-viewport>

    @if (!items().length && !store.loading()) {
      <div class="empty-state graph__empty">
        <app-icon name="commit" [size]="26" />
        <p>Nenhum commit ainda. Prepare arquivos e faça o primeiro commit no painel à direita.</p>
      </div>
    }

    <ng-template #commitMenu let-commit>
      <div class="menu" cdkMenu>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.checkoutCommit(commit.sha)"
        >
          <app-icon name="commit" [size]="14" /> Checkout deste commit
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.createBranch(commit.sha)"
        >
          <app-icon name="branch-plus" [size]="14" /> Criar branch aqui
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="
            actions.createTag(commit.sha, menuRef()?.name ?? shortSha(commit.sha))
          "
        >
          <app-icon name="tag" [size]="14" /> Criar tag aqui
        </button>
        @if (menuRef(); as ref) {
          @if (ref.type === 'local') {
            <button
              class="menu__item"
              cdkMenuItem
              [disabled]="!!actions.busy()"
              (cdkMenuItemTriggered)="actions.renameBranch(ref.name)"
            >
              <app-icon name="pencil" [size]="14" /> Renomear branch {{ ref.name }}
            </button>
            <button
              class="menu__item"
              cdkMenuItem
              [disabled]="!!actions.busy()"
              (cdkMenuItemTriggered)="actions.pullBranch(ref.name)"
            >
              <app-icon name="arrow-down" [size]="14" /> Pull de {{ ref.name }}
            </button>
            <button
              class="menu__item"
              cdkMenuItem
              [disabled]="!!actions.busy()"
              (cdkMenuItemTriggered)="actions.pushBranch(ref.name)"
            >
              <app-icon name="arrow-up" [size]="14" /> Push de {{ ref.name }}
            </button>
          }
          @if (ref.type === 'tag') {
            <button
              class="menu__item"
              cdkMenuItem
              [disabled]="!!actions.busy() || !hasRemote()"
              (cdkMenuItemTriggered)="actions.pushTag(ref.name)"
            >
              <app-icon name="arrow-up" [size]="14" /> Enviar tag {{ ref.name }} para o remoto
            </button>
            <button
              class="menu__item menu__item--danger"
              cdkMenuItem
              (cdkMenuItemTriggered)="actions.deleteTag(ref.name)"
            >
              <app-icon name="trash" [size]="14" /> Excluir tag {{ ref.name }}
            </button>
          }
        }
        <div class="menu__separator"></div>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.cherryPick(commit.sha)"
        >
          <app-icon name="merge" [size]="14" /> Cherry-pick
        </button>
        <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="actions.revert(commit.sha)">
          <app-icon name="undo" [size]="14" /> Reverter commit
        </button>
        <div class="menu__separator"></div>
        <span class="eyebrow menu__label">Reset da branch atual para cá</span>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.reset(commit.sha, 'soft')"
        >
          Soft — mantém staged
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.reset(commit.sha, 'mixed')"
        >
          Mixed — mantém no working tree
        </button>
        <button
          class="menu__item menu__item--danger"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.reset(commit.sha, 'hard')"
        >
          Hard — descarta alterações
        </button>
        <div class="menu__separator"></div>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.copy(commit.sha, 'Hash')"
        >
          <app-icon name="copy" [size]="14" /> Copiar hash ({{ shortSha(commit.sha) }})
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.copy(commit.subject, 'Mensagem')"
        >
          <app-icon name="copy" [size]="14" /> Copiar mensagem
        </button>
      </div>
    </ng-template>
  `,
})
export class CommitGraph {
  protected readonly store = inject(RepositoryStore);
  protected readonly actions = inject(GitActions);
  private readonly viewport = viewChild.required(CdkVirtualScrollViewport);
  private readonly injector = inject(Injector);
  protected readonly columns = inject(GraphColumnsStore);
  private readonly headerTrack = viewChild.required<ElementRef<HTMLElement>>('headerTrack');

  protected readonly headerColumns: readonly { id: GraphColumnId; label: string }[] = [
    { id: 'refs', label: 'Branch / tag' },
    { id: 'graph', label: 'Gráfico' },
    { id: 'message', label: 'Mensagem do commit' },
    { id: 'author', label: 'Autor' },
    { id: 'date', label: 'Data' },
  ];
  protected readonly resizing = signal(false);
  /** Abaixo disso a árvore ganha rolagem lateral em vez de espremer as colunas. */
  protected readonly minWidth = computed(
    () =>
      this.columns.refs() +
      this.graphColumnWidth() +
      this.columns.message() +
      this.columns.author() +
      this.columns.date(),
  );

  /** Chave da linha selecionada; só muda quando a seleção aponta para outra linha. */
  private readonly selectedKey = computed(() => {
    const selection = this.store.selection();
    if (selection?.kind === 'commit') return selection.sha;
    return selection?.kind === 'wip' ? 'wip' : null;
  });

  constructor() {
    // Quando a seleção vem de fora (branch ou tag na barra lateral), rola a árvore até a linha,
    // inclusive ao clicar de novo na mesma branch depois de rolar a árvore para longe.
    effect(() => {
      const key = this.selectedKey();
      this.store.revealRequest();
      if (!key) return;
      const index = untracked(() => this.items().findIndex((item) => item.key === key));
      if (index < 0) return;
      afterNextRender(() => this.scrollIntoView(index, true), { injector: this.injector });
    });
  }

  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly relativeDate = relativeDate;
  protected readonly absoluteDate = absoluteDate;
  protected readonly initials = initials;
  protected readonly avatarColor = avatarColor;
  protected readonly shortSha = shortSha;

  /** Chip de branch/tag que recebeu o clique direito; `null` quando foi no resto da linha. */
  protected readonly menuRef = signal<{ name: string; type: string } | null>(null);
  protected readonly hasRemote = computed(() => (this.store.refs()?.remotes.length ?? 0) > 0);

  protected noteMenuRef(event: MouseEvent): void {
    const chip = (event.target as Element | null)?.closest<HTMLElement>('[data-ref-name]');
    const name = chip?.dataset['refName'];
    const type = chip?.dataset['refType'];
    this.menuRef.set(name && type ? { name, type } : null);
  }

  protected readonly headIndex = computed(() => {
    const head = this.store.repo()?.headSha;
    return head ? this.store.commits().findIndex((commit) => commit.sha === head) : -1;
  });
  private readonly headRow = computed(() => this.store.graph()[this.headIndex()]);
  protected readonly wipColumn = computed(() => this.headRow()?.column ?? 0);
  protected readonly wipColor = computed(() => this.headRow()?.color ?? 0);

  protected readonly items = computed<GraphItem[]>(() => {
    const rows = this.store.graph();
    const commits = this.store.commits().map((commit, index): GraphItem => ({
      kind: 'commit',
      key: commit.sha,
      commit,
      row: rows[index],
    }));
    return this.store.changeCount() > 0 ? [{ kind: 'wip', key: 'wip' }, ...commits] : commits;
  });

  protected readonly graphColumnWidth = computed(() => {
    const custom = this.columns.graph();
    if (custom !== null) return custom;
    const lanes = this.store.graph().reduce((max, row) => Math.max(max, row.width), 1);
    return Math.min(MAX_GRAPH_WIDTH, Math.max(MIN_GRAPH_WIDTH, graphWidth(lanes)));
  });

  protected laneOf(item: GraphItem): string {
    return laneColor(item.kind === 'commit' ? item.row.color : this.wipColor());
  }

  protected hasVisibleRefs(commit: Commit): boolean {
    return commit.refs.some((ref) => ref.type !== 'head');
  }

  protected trackItem(_index: number, item: GraphItem): string {
    return item.key;
  }

  protected isSelected(item: GraphItem): boolean {
    const selection = this.store.selection();
    if (!selection) return false;
    return item.kind === 'wip'
      ? selection.kind === 'wip'
      : selection.kind === 'commit' && selection.sha === item.key;
  }

  protected select(item: GraphItem): void {
    void this.store.select(
      item.kind === 'wip' ? { kind: 'wip' } : { kind: 'commit', sha: item.key },
    );
  }

  /** O cabeçalho fica fora da área que rola: acompanha a rolagem lateral das linhas. */
  protected syncHeader(): void {
    this.headerTrack().nativeElement.scrollLeft = this.viewport().measureScrollOffset('left');
  }

  /** Arrastar a divisória à direita do título muda a largura da coluna. */
  protected startResize(event: PointerEvent, id: GraphColumnId): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.target as HTMLElement;
    const startX = event.clientX;
    const startWidth = handle.parentElement!.getBoundingClientRect().width;
    handle.setPointerCapture(event.pointerId);
    this.resizing.set(true);
    const move = (moveEvent: PointerEvent) =>
      this.columns.resize(id, startWidth + moveEvent.clientX - startX);
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      this.resizing.set(false);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  }

  protected onScrolled(index: number): void {
    if (index > this.items().length - LOAD_MORE_THRESHOLD) void this.store.loadMoreCommits();
  }

  /** Setas para cima/baixo mudam o commit selecionado, como numa lista nativa. */
  protected onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = this.items();
    const current = items.findIndex((item) => this.isSelected(item));
    const next = Math.min(
      items.length - 1,
      Math.max(0, current + (event.key === 'ArrowDown' ? 1 : -1)),
    );
    if (next === current || !items[next]) return;
    this.select(items[next]);
    this.scrollIntoView(next);
  }

  /**
   * Rola só se a linha estiver fora da tela. `center` põe a linha no meio (salto de longe);
   * sem ele, rola o mínimo (navegação pelas setas).
   */
  private scrollIntoView(index: number, center = false): void {
    const viewport = this.viewport();
    const visibleRows = Math.floor(viewport.getViewportSize() / ROW_HEIGHT);
    const top = viewport.measureScrollOffset() / ROW_HEIGHT;
    if (index >= Math.ceil(top) && index < Math.floor(top) + visibleRows) return;
    if (center) viewport.scrollToIndex(Math.max(0, index - Math.floor(visibleRows / 2)));
    else if (index < top) viewport.scrollToIndex(index);
    else viewport.scrollToIndex(index - visibleRows + 1);
  }
}
