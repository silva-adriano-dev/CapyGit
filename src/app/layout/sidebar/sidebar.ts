import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { CdkContextMenuTrigger, CdkMenu, CdkMenuItem } from '@angular/cdk/menu';
import type { Branch, Stash } from '../../../../shared/types';
import { BranchDragService, DraggedBranch } from '../../features/branch-drag/branch-drag.service';
import { BranchMenuActions } from '../../features/branch-drag/branch-menu-actions';
import { GitActions } from '../../core/state/git-actions';
import { RepositoryStore } from '../../core/state/repository.store';
import { Icon } from '../../shared/icon/icon';
import { branchTreeRows } from './branch-tree';
import { preferences } from '../../core/preferences/preferences';

type SectionId = 'local' | 'remote' | 'pull-requests' | 'tags' | 'stashes' | 'submodules';

const OPEN_SECTIONS_KEY = 'capygit.secoesAbertas';

function loadOpenSections(): ReadonlySet<SectionId> {
  try {
    const saved: unknown = JSON.parse(preferences.get(OPEN_SECTIONS_KEY) ?? 'null');
    if (Array.isArray(saved)) return new Set(saved as SectionId[]);
  } catch {
    // Valor corrompido: volta ao padrão.
  }
  return new Set(['local']);
}

/** Branches, remotos, tags e stashes do repositório (B1, B3, T2) com filtro (B8). */
@Component({
  selector: 'app-sidebar',
  imports: [BranchMenuActions, CdkContextMenuTrigger, CdkMenu, CdkMenuItem, Icon, NgTemplateOutlet],
  styleUrl: './sidebar.scss',
  template: `
    <div class="sidebar__filter">
      <app-icon name="search" [size]="14" />
      <input
        type="search"
        placeholder="Filtrar"
        aria-label="Filtrar branches, tags e stashes"
        [disabled]="!store.repo()"
        [value]="filter()"
        (input)="filter.set($any($event.target).value)"
      />
    </div>

    <nav class="sidebar__sections" aria-label="Navegação do repositório">
      <!-- Local -->
      <section class="sidebar__section">
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('local')"
          (click)="toggle('local')"
        >
          <app-icon class="sidebar__section-icon" name="monitor" [size]="12" />
          <span class="sidebar__title">Local</span>
          <span class="sidebar__total">{{ local().length }}</span>
          <app-icon class="sidebar__toggle" name="chevron-right" [size]="11" />
        </button>
        @if (isOpen('local')) {
          @for (row of localRows(); track row.kind === 'folder' ? 'd:' + row.path : row.item.name) {
            @if (row.kind === 'folder') {
              <ng-container
                *ngTemplateOutlet="folderRow; context: { $implicit: row, scope: 'local' }"
              />
            } @else {
              @let branch = row.item;
              <button
                type="button"
                class="sidebar__item"
                [style.--depth]="row.depth"
                [class.sidebar__item--current]="branch.isCurrent"
                [class.sidebar__item--selected]="branch.sha === selectedSha()"
                [title]="branchTitle(branch)"
                (click)="selectCommit(branch.sha)"
                (dblclick)="!branch.isCurrent && actions.checkout(branch.name, 'local')"
                draggable="true"
                [class.sidebar__item--drop]="drag.hovered() === branch.name"
                (dragstart)="drag.start($event, dragged(branch, 'local'))"
                (dragend)="drag.end()"
                (dragover)="drag.over($event, dragged(branch, 'local'))"
                (dragleave)="drag.leave(dragged(branch, 'local'))"
                (drop)="drag.dropOn($event, dragged(branch, 'local'))"
                [cdkContextMenuTriggerFor]="localMenu"
                [cdkContextMenuTriggerData]="{ $implicit: branch }"
              >
                <app-icon [name]="branch.isCurrent ? 'check' : 'branch'" [size]="13" />
                <span class="sidebar__name">{{ row.label }}</span>
                @if (branch.behind) {
                  <span class="sidebar__sync" title="Atrás do upstream">↓{{ branch.behind }}</span>
                }
                @if (branch.ahead) {
                  <span class="sidebar__sync" title="À frente do upstream"
                    >↑{{ branch.ahead }}</span
                  >
                }
              </button>
            }
          } @empty {
            <p class="sidebar__empty">{{ emptyText() }}</p>
          }
        }
      </section>

      <!-- Remotos -->
      <section class="sidebar__section">
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('remote')"
          (click)="toggle('remote')"
        >
          <app-icon class="sidebar__section-icon" name="cloud" [size]="12" />
          <span class="sidebar__title">Remote</span>
          <span class="sidebar__total">{{ remoteCount() }}</span>
          <app-icon class="sidebar__toggle" name="chevron-right" [size]="11" />
        </button>
        @if (isOpen('remote')) {
          @for (group of remoteGroups(); track group.name) {
            <div class="sidebar__group" [title]="group.url">{{ group.name }}</div>
            @for (
              row of group.rows;
              track row.kind === 'folder' ? 'd:' + row.path : row.item.name
            ) {
              @if (row.kind === 'folder') {
                <ng-container
                  *ngTemplateOutlet="
                    folderRow;
                    context: { $implicit: row, scope: 'remote:' + group.name }
                  "
                />
              } @else {
                <button
                  type="button"
                  class="sidebar__item"
                  [style.--depth]="row.depth + 1"
                  [class.sidebar__item--selected]="row.item.sha === selectedSha()"
                  [title]="
                    row.item.name +
                    ' — duplo clique: checkout; se a local estiver diferente, pergunta se reseta para a remota'
                  "
                  (click)="selectCommit(row.item.sha)"
                  (dblclick)="actions.openRemoteBranch(row.item)"
                  draggable="true"
                  (dragstart)="drag.start($event, dragged(row.item, 'remote'))"
                  (dragend)="drag.end()"
                  [cdkContextMenuTriggerFor]="remoteMenu"
                  [cdkContextMenuTriggerData]="{ $implicit: row.item }"
                >
                  <app-icon name="branch" [size]="13" />
                  <span class="sidebar__name">{{ row.label }}</span>
                </button>
              }
            }
          } @empty {
            <p class="sidebar__empty">
              {{ store.repo() ? 'Nenhum remote configurado' : 'Nenhum item' }}
            </p>
          }
        }
      </section>

      <!-- Pull requests -->
      <section class="sidebar__section">
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('pull-requests')"
          (click)="toggle('pull-requests')"
        >
          <app-icon class="sidebar__section-icon" name="pull-request" [size]="12" />
          <span class="sidebar__title">Pull requests</span>
          <app-icon class="sidebar__toggle" name="chevron-right" [size]="11" />
        </button>
        @if (isOpen('pull-requests')) {
          <p class="sidebar__empty">Conecte uma conta GitHub/GitLab (Fase 6).</p>
        }
      </section>

      <!-- Tags -->
      <section class="sidebar__section">
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('tags')"
          (click)="toggle('tags')"
        >
          <app-icon class="sidebar__section-icon" name="tag" [size]="12" />
          <span class="sidebar__title">Tags</span>
          <span class="sidebar__total">{{ tags().length }}</span>
          <app-icon class="sidebar__toggle" name="chevron-right" [size]="11" />
        </button>
        @if (isOpen('tags')) {
          @for (tag of tags(); track tag.name) {
            <button
              type="button"
              class="sidebar__item"
              [class.sidebar__item--selected]="tag.sha === selectedSha()"
              (click)="selectCommit(tag.sha)"
              [cdkContextMenuTriggerFor]="tagMenu"
              [cdkContextMenuTriggerData]="{ $implicit: tag }"
            >
              <app-icon name="tag" [size]="13" />
              <span class="sidebar__name">{{ tag.name }}</span>
            </button>
          } @empty {
            <p class="sidebar__empty">Nenhum item</p>
          }
        }
      </section>

      <!-- Stashes -->
      <section class="sidebar__section">
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('stashes')"
          (click)="toggle('stashes')"
        >
          <app-icon class="sidebar__section-icon" name="archive" [size]="12" />
          <span class="sidebar__title">Stashes</span>
          <span class="sidebar__total">{{ stashes().length }}</span>
          <app-icon class="sidebar__toggle" name="chevron-right" [size]="11" />
        </button>
        @if (isOpen('stashes')) {
          @for (stash of stashes(); track stash.sha) {
            <button
              type="button"
              class="sidebar__item"
              [class.sidebar__item--selected]="stash.sha === selectedSha()"
              [title]="
                stash.message +
                ' — clique para ver os arquivos, duplo clique para aplicar (o stash continua na lista)'
              "
              (click)="selectStash(stash)"
              (dblclick)="actions.stashApply(stash.index)"
              [cdkContextMenuTriggerFor]="stashMenu"
              [cdkContextMenuTriggerData]="{ $implicit: stash }"
            >
              <app-icon name="archive" [size]="13" />
              <span class="sidebar__name">{{ stash.message }}</span>
            </button>
          } @empty {
            <p class="sidebar__empty">Nenhum item</p>
          }
        }
      </section>

      <!-- Submódulos -->
      <section class="sidebar__section">
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('submodules')"
          (click)="toggle('submodules')"
        >
          <app-icon class="sidebar__section-icon" name="package" [size]="12" />
          <span class="sidebar__title">Submódulos</span>
          <app-icon class="sidebar__toggle" name="chevron-right" [size]="11" />
        </button>
        @if (isOpen('submodules')) {
          <p class="sidebar__empty">Suporte a submódulos chega depois da 1.0.</p>
        }
      </section>
    </nav>

    <ng-template #folderRow let-folder let-scope="scope">
      <button
        type="button"
        class="sidebar__item sidebar__folder"
        [style.--depth]="scope === 'local' ? folder.depth : folder.depth + 1"
        [attr.aria-expanded]="folder.open"
        [title]="
          folder.path + '/ — ' + folder.count + (folder.count === 1 ? ' branch' : ' branches')
        "
        (click)="toggleFolder(scope, folder.path)"
      >
        <app-icon
          class="sidebar__chevron"
          [name]="folder.open ? 'chevron-down' : 'chevron-right'"
          [size]="12"
        />
        <app-icon [name]="folder.open ? 'folder-open' : 'folder'" [size]="13" />
        <span class="sidebar__name">{{ folder.name }}</span>
        @if (folder.containsCurrent && !folder.open) {
          <span class="sidebar__current-dot" title="Contém a branch atual"></span>
        }
        <span class="sidebar__count">{{ folder.count }}</span>
      </button>
    </ng-template>

    <ng-template #localMenu let-branch>
      <div class="menu" cdkMenu>
        <button
          class="menu__item"
          cdkMenuItem
          [disabled]="branch.isCurrent"
          (cdkMenuItemTriggered)="actions.checkout(branch.name, 'local')"
        >
          <app-icon name="check" [size]="14" /> Checkout
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.createBranch(branch.sha)"
        >
          <app-icon name="branch-plus" [size]="14" /> Nova branch a partir daqui
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.createTag(branch.sha, branch.name)"
        >
          <app-icon name="tag" [size]="14" /> Criar tag aqui
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          [disabled]="!!actions.busy()"
          (cdkMenuItemTriggered)="actions.renameBranch(branch.name)"
        >
          <app-icon name="pencil" [size]="14" /> Renomear branch
        </button>
        <div class="menu__separator"></div>
        <button
          class="menu__item"
          cdkMenuItem
          [disabled]="!!actions.busy()"
          (cdkMenuItemTriggered)="actions.pullBranch(branch.name)"
        >
          <app-icon name="arrow-down" [size]="14" /> Pull de {{ branch.name }}
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          [disabled]="!!actions.busy()"
          (cdkMenuItemTriggered)="actions.pushBranch(branch.name)"
        >
          <app-icon name="arrow-up" [size]="14" /> Push de {{ branch.name }}
        </button>
        <div class="menu__separator"></div>
        <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="selectCommit(branch.sha)">
          <app-icon name="commit" [size]="14" /> Mostrar commit
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.copy(branch.name, 'Nome da branch')"
        >
          <app-icon name="copy" [size]="14" /> Copiar nome
        </button>
        <app-branch-menu-actions [name]="branch.name" [sha]="branch.sha" />
        <div class="menu__separator"></div>
        <button
          class="menu__item menu__item--danger"
          cdkMenuItem
          [disabled]="branch.isCurrent"
          (cdkMenuItemTriggered)="actions.deleteBranch(branch.name)"
        >
          <app-icon name="trash" [size]="14" /> Excluir branch
        </button>
      </div>
    </ng-template>

    <ng-template #remoteMenu let-branch>
      <div class="menu" cdkMenu>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.checkout(branch.name, 'remote')"
        >
          <app-icon name="check" [size]="14" /> Checkout (branch local com tracking)
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.createTag(branch.sha, branch.name)"
        >
          <app-icon name="tag" [size]="14" /> Criar tag aqui
        </button>
        <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="selectCommit(branch.sha)">
          <app-icon name="commit" [size]="14" /> Mostrar commit
        </button>
        <app-branch-menu-actions [name]="branch.name" [sha]="branch.sha" />
      </div>
    </ng-template>

    <ng-template #tagMenu let-tag>
      <div class="menu" cdkMenu>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.checkoutCommit(tag.sha)"
        >
          <app-icon name="commit" [size]="14" /> Checkout da tag
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.createBranch(tag.sha)"
        >
          <app-icon name="branch-plus" [size]="14" /> Nova branch a partir da tag
        </button>
        @if (hasRemote()) {
          <button
            class="menu__item"
            cdkMenuItem
            [disabled]="!!actions.busy()"
            (cdkMenuItemTriggered)="actions.pushTag(tag.name)"
          >
            <app-icon name="arrow-up" [size]="14" /> Enviar tag para o remoto
          </button>
        }
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.copy(tag.name, 'Nome da tag')"
        >
          <app-icon name="copy" [size]="14" /> Copiar nome
        </button>
        <div class="menu__separator"></div>
        <button
          class="menu__item menu__item--danger"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.deleteTag(tag.name)"
        >
          <app-icon name="trash" [size]="14" /> Excluir tag
        </button>
      </div>
    </ng-template>

    <ng-template #stashMenu let-stash>
      <div class="menu" cdkMenu>
        <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="selectStash(stash)">
          <app-icon name="file-diff" [size]="14" /> Ver arquivos
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.stashApply(stash.index)"
        >
          <app-icon name="archive-restore" [size]="14" /> Aplicar
        </button>
        <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="actions.stashRename(stash)">
          <app-icon name="pencil" [size]="14" /> Renomear…
        </button>
        <div class="menu__separator"></div>
        <button
          class="menu__item menu__item--danger"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.stashDrop(stash)"
        >
          <app-icon name="trash" [size]="14" /> Excluir
        </button>
      </div>
    </ng-template>
  `,
})
export class Sidebar {
  protected readonly store = inject(RepositoryStore);
  protected readonly actions = inject(GitActions);
  protected readonly drag = inject(BranchDragService);

  protected dragged(branch: Branch, kind: 'local' | 'remote'): DraggedBranch {
    return { name: branch.name, kind, sha: branch.sha };
  }

  protected readonly filter = signal('');
  /** Na primeira vez só Local vem aberta; depois, fica como o usuário deixou. */
  private readonly openSections = signal<ReadonlySet<SectionId>>(loadOpenSections());

  /** Pastas de branch abertas, por escopo (`local:feature`, `remote:origin:feature`). */
  private readonly openFolders = signal<ReadonlySet<string>>(new Set());

  private readonly matches = (name: string) =>
    name.toLowerCase().includes(this.filter().trim().toLowerCase());
  private readonly filtering = computed(() => this.filter().trim() !== '');

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** Commit selecionado na árvore: as branches e tags que apontam para ele ganham destaque. */
  protected readonly selectedSha = computed(() => {
    const selection = this.store.selection();
    return selection?.kind === 'commit' ? selection.sha : null;
  });

  constructor() {
    // Abre as pastas onde estão as branches do commit selecionado e rola a lista até elas.
    effect(() => {
      const sha = this.selectedSha();
      if (!sha) return;
      untracked(() => this.revealInSidebar(sha));
    });
  }

  private revealInSidebar(sha: string): void {
    const keys: string[] = [];
    for (const branch of this.store.localBranches()) {
      if (branch.sha === sha) keys.push(...folderKeys('local', branch.name));
    }
    for (const branch of this.store.remoteBranches()) {
      if (branch.sha !== sha || !branch.remote) continue;
      const name = branch.name.slice(branch.remote.length + 1);
      keys.push(...folderKeys(`remote:${branch.remote}`, name));
    }
    if (keys.some((key) => !this.openFolders().has(key))) {
      this.openFolders.update((open) => new Set([...open, ...keys]));
    }
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector('.sidebar__item--selected')
          ?.scrollIntoView({ block: 'nearest' }),
      { injector: this.injector },
    );
  }

  protected readonly local = computed(() =>
    this.store.localBranches().filter((branch) => this.matches(branch.name)),
  );
  protected readonly localRows = computed(() =>
    branchTreeRows(this.local(), {
      nameOf: (branch) => branch.name,
      isCurrent: (branch) => branch.isCurrent,
      isOpen: (path) => this.isFolderOpen('local', path),
    }),
  );
  protected readonly hasRemote = computed(() => (this.store.refs()?.remotes.length ?? 0) > 0);
  protected readonly tags = computed(() =>
    (this.store.refs()?.tags ?? []).filter((tag) => this.matches(tag.name)),
  );
  protected readonly stashes = computed(() =>
    (this.store.refs()?.stashes ?? []).filter((stash) => this.matches(stash.message)),
  );
  protected readonly remoteGroups = computed(() =>
    (this.store.refs()?.remotes ?? []).map((remote) => {
      const branches = this.store
        .remoteBranches()
        .filter((branch) => branch.remote === remote.name && this.matches(branch.name));
      const scope = `remote:${remote.name}`;
      return {
        name: remote.name,
        url: remote.fetchUrl,
        branches,
        rows: branchTreeRows(branches, {
          nameOf: (branch) => branch.name.slice(remote.name.length + 1),
          isOpen: (path) => this.isFolderOpen(scope, path),
        }),
      };
    }),
  );
  protected readonly remoteCount = computed(() =>
    this.remoteGroups().reduce((total, group) => total + group.branches.length, 0),
  );
  protected readonly emptyText = computed(() =>
    this.store.repo() ? 'Nenhuma branch ainda' : 'Nenhum item',
  );

  protected isOpen(id: SectionId): boolean {
    return this.openSections().has(id);
  }

  protected toggle(id: SectionId): void {
    this.openSections.update((open) => {
      const next = new Set(open);
      if (!next.delete(id)) next.add(id);
      return next;
    });
    preferences.set(OPEN_SECTIONS_KEY, JSON.stringify([...this.openSections()]));
  }

  /** Pastas começam fechadas; enquanto há filtro, todas abrem para mostrar o que casou. */
  private isFolderOpen(scope: string, path: string): boolean {
    return this.filtering() || this.openFolders().has(`${scope}:${path}`);
  }

  protected toggleFolder(scope: string, path: string): void {
    const key = `${scope}:${path}`;
    this.openFolders.update((open) => {
      const next = new Set(open);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  protected selectCommit(sha: string): void {
    void this.store.revealCommit(sha);
  }

  /** O stash não aparece na árvore: só seleciona, e os detalhes mostram os arquivos dele. */
  protected selectStash(stash: Stash): void {
    void this.store.select({ kind: 'commit', sha: stash.sha });
  }

  protected branchTitle(branch: Branch): string {
    const upstream = branch.upstreamGone
      ? 'upstream removido do remoto'
      : branch.upstream
        ? `segue ${branch.upstream}`
        : 'sem upstream';
    return `${branch.name} — ${upstream}${branch.isCurrent ? ' (atual)' : ' — duplo clique para checkout'}`;
  }
}

/** Chaves das pastas que contêm a branch: `feature/auth/token` → `feature`, `feature/auth`. */
function folderKeys(scope: string, name: string): string[] {
  const segments = name.split('/').slice(0, -1);
  return segments.map((_, index) => `${scope}:${segments.slice(0, index + 1).join('/')}`);
}
