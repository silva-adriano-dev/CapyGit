import { Component, computed, inject, signal } from '@angular/core';
import { CdkContextMenuTrigger, CdkMenu, CdkMenuItem } from '@angular/cdk/menu';
import type { Branch } from '../../../../shared/types';
import { GitActions } from '../../core/state/git-actions';
import { RepositoryStore } from '../../core/state/repository.store';
import { Icon } from '../../shared/icon/icon';

type SectionId = 'local' | 'remote' | 'pull-requests' | 'tags' | 'stashes' | 'submodules';

/** Branches, remotos, tags e stashes do repositório (B1, B3, T2) com filtro (B8). */
@Component({
  selector: 'app-sidebar',
  imports: [CdkContextMenuTrigger, CdkMenu, CdkMenuItem, Icon],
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
      <section>
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('local')"
          (click)="toggle('local')"
        >
          <app-icon
            class="sidebar__chevron"
            [name]="isOpen('local') ? 'chevron-down' : 'chevron-right'"
            [size]="13"
          />
          <app-icon name="monitor" [size]="15" />
          <span class="sidebar__title">Local</span>
          <span class="badge">{{ local().length }}</span>
        </button>
        @if (isOpen('local')) {
          @for (branch of local(); track branch.name) {
            <button
              type="button"
              class="sidebar__item"
              [class.sidebar__item--current]="branch.isCurrent"
              [title]="branchTitle(branch)"
              (dblclick)="!branch.isCurrent && actions.checkout(branch.name, 'local')"
              [cdkContextMenuTriggerFor]="localMenu"
              [cdkContextMenuTriggerData]="{ $implicit: branch }"
            >
              <app-icon [name]="branch.isCurrent ? 'check' : 'branch'" [size]="13" />
              <span class="sidebar__name">{{ branch.name }}</span>
              @if (branch.behind) {
                <span class="sidebar__sync" title="Atrás do upstream">↓{{ branch.behind }}</span>
              }
              @if (branch.ahead) {
                <span class="sidebar__sync" title="À frente do upstream">↑{{ branch.ahead }}</span>
              }
            </button>
          } @empty {
            <p class="sidebar__empty">{{ emptyText() }}</p>
          }
        }
      </section>

      <!-- Remotos -->
      <section>
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('remote')"
          (click)="toggle('remote')"
        >
          <app-icon
            class="sidebar__chevron"
            [name]="isOpen('remote') ? 'chevron-down' : 'chevron-right'"
            [size]="13"
          />
          <app-icon name="cloud" [size]="15" />
          <span class="sidebar__title">Remote</span>
          <span class="badge">{{ remoteCount() }}</span>
        </button>
        @if (isOpen('remote')) {
          @for (group of remoteGroups(); track group.name) {
            <div class="sidebar__group" [title]="group.url">{{ group.name }}</div>
            @for (branch of group.branches; track branch.name) {
              <button
                type="button"
                class="sidebar__item sidebar__item--nested"
                title="Duplo clique para fazer checkout (cria a branch local com tracking)"
                (dblclick)="actions.checkout(branch.name, 'remote')"
                [cdkContextMenuTriggerFor]="remoteMenu"
                [cdkContextMenuTriggerData]="{ $implicit: branch }"
              >
                <app-icon name="branch" [size]="13" />
                <span class="sidebar__name">{{ branch.name.slice(group.name.length + 1) }}</span>
              </button>
            }
          } @empty {
            <p class="sidebar__empty">
              {{ store.repo() ? 'Nenhum remote configurado' : 'Nenhum item' }}
            </p>
          }
        }
      </section>

      <!-- Pull requests -->
      <section>
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('pull-requests')"
          (click)="toggle('pull-requests')"
        >
          <app-icon
            class="sidebar__chevron"
            [name]="isOpen('pull-requests') ? 'chevron-down' : 'chevron-right'"
            [size]="13"
          />
          <app-icon name="pull-request" [size]="15" />
          <span class="sidebar__title">Pull requests</span>
        </button>
        @if (isOpen('pull-requests')) {
          <p class="sidebar__empty">Conecte uma conta GitHub/GitLab (Fase 6).</p>
        }
      </section>

      <!-- Tags -->
      <section>
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('tags')"
          (click)="toggle('tags')"
        >
          <app-icon
            class="sidebar__chevron"
            [name]="isOpen('tags') ? 'chevron-down' : 'chevron-right'"
            [size]="13"
          />
          <app-icon name="tag" [size]="15" />
          <span class="sidebar__title">Tags</span>
          <span class="badge">{{ tags().length }}</span>
        </button>
        @if (isOpen('tags')) {
          @for (tag of tags(); track tag.name) {
            <button
              type="button"
              class="sidebar__item"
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
      <section>
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('stashes')"
          (click)="toggle('stashes')"
        >
          <app-icon
            class="sidebar__chevron"
            [name]="isOpen('stashes') ? 'chevron-down' : 'chevron-right'"
            [size]="13"
          />
          <app-icon name="archive" [size]="15" />
          <span class="sidebar__title">Stashes</span>
          <span class="badge">{{ stashes().length }}</span>
        </button>
        @if (isOpen('stashes')) {
          @for (stash of stashes(); track stash.sha) {
            <button
              type="button"
              class="sidebar__item"
              [title]="stash.message + ' — duplo clique para aplicar e remover (pop)'"
              (dblclick)="actions.stashPop(stash.index)"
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
      <section>
        <button
          type="button"
          class="sidebar__header"
          [attr.aria-expanded]="isOpen('submodules')"
          (click)="toggle('submodules')"
        >
          <app-icon
            class="sidebar__chevron"
            [name]="isOpen('submodules') ? 'chevron-down' : 'chevron-right'"
            [size]="13"
          />
          <app-icon name="package" [size]="15" />
          <span class="sidebar__title">Submódulos</span>
        </button>
        @if (isOpen('submodules')) {
          <p class="sidebar__empty">Suporte a submódulos chega depois da 1.0.</p>
        }
      </section>
    </nav>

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
        <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="selectCommit(branch.sha)">
          <app-icon name="commit" [size]="14" /> Mostrar commit
        </button>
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
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.stashPop(stash.index)"
        >
          <app-icon name="archive-restore" [size]="14" /> Aplicar e remover (pop)
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.stashApply(stash.index)"
        >
          <app-icon name="archive-restore" [size]="14" /> Aplicar e manter
        </button>
        <div class="menu__separator"></div>
        <button
          class="menu__item menu__item--danger"
          cdkMenuItem
          (cdkMenuItemTriggered)="actions.stashDrop(stash.index)"
        >
          <app-icon name="trash" [size]="14" /> Descartar stash
        </button>
      </div>
    </ng-template>
  `,
})
export class Sidebar {
  protected readonly store = inject(RepositoryStore);
  protected readonly actions = inject(GitActions);

  protected readonly filter = signal('');
  private readonly openSections = signal<ReadonlySet<SectionId>>(
    new Set(['local', 'remote', 'tags', 'stashes']),
  );

  private readonly matches = (name: string) =>
    name.toLowerCase().includes(this.filter().trim().toLowerCase());

  protected readonly local = computed(() =>
    this.store.localBranches().filter((branch) => this.matches(branch.name)),
  );
  protected readonly tags = computed(() =>
    (this.store.refs()?.tags ?? []).filter((tag) => this.matches(tag.name)),
  );
  protected readonly stashes = computed(() =>
    (this.store.refs()?.stashes ?? []).filter((stash) => this.matches(stash.message)),
  );
  protected readonly remoteGroups = computed(() =>
    (this.store.refs()?.remotes ?? []).map((remote) => ({
      name: remote.name,
      url: remote.fetchUrl,
      branches: this.store
        .remoteBranches()
        .filter((branch) => branch.remote === remote.name && this.matches(branch.name)),
    })),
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
  }

  protected selectCommit(sha: string): void {
    void this.store.select({ kind: 'commit', sha });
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
