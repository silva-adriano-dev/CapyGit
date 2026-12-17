import { Component, computed, inject } from '@angular/core';
import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { GitActions } from '../../core/state/git-actions';
import { RemoteWatch } from '../../core/state/remote-watch';
import { RepositoryStore } from '../../core/state/repository.store';
import { ThemePreference, ThemeService } from '../../core/theme/theme.service';
import { Icon } from '../../shared/icon/icon';
import { IconName } from '../../shared/icon/icons';

const THEME: Readonly<Record<ThemePreference, { label: string; icon: IconName }>> = {
  dark: { label: 'Tema escuro', icon: 'moon' },
  light: { label: 'Tema claro', icon: 'sun' },
  system: { label: 'Tema do sistema', icon: 'monitor' },
};

@Component({
  selector: 'app-toolbar',
  imports: [CdkMenu, CdkMenuItem, CdkMenuTrigger, Icon],
  styleUrl: './toolbar.scss',
  template: `
    <div class="toolbar__context">
      <button type="button" class="toolbar__selector" [cdkMenuTriggerFor]="repoMenu">
        <span class="eyebrow">Repositório</span>
        <span class="toolbar__selector-value">
          <app-icon name="folder-git" [size]="14" />
          <span class="toolbar__ellipsis">{{ repo()?.name ?? 'Nenhum aberto' }}</span>
          <app-icon name="chevron-down" [size]="13" />
        </span>
      </button>
      <span class="toolbar__divider"></span>
      <button
        type="button"
        class="toolbar__selector"
        [disabled]="!repo()"
        [cdkMenuTriggerFor]="branchMenu"
      >
        <span class="eyebrow">Branch</span>
        <span class="toolbar__selector-value">
          <app-icon name="branch" [size]="14" />
          <span class="toolbar__ellipsis">{{ branchLabel() }}</span>
          <app-icon name="chevron-down" [size]="13" />
        </span>
      </button>
    </div>

    <div class="toolbar__actions" role="group" aria-label="Ações do repositório">
      <div class="toolbar__group">
        <button
          type="button"
          class="toolbar__action"
          disabled
          title="Desfazer via reflog chega na Fase 7"
        >
          <app-icon name="undo" [size]="18" /><span>Desfazer</span>
        </button>
        <button type="button" class="toolbar__action" disabled title="Refazer chega depois da 1.0">
          <app-icon name="redo" [size]="18" /><span>Refazer</span>
        </button>
      </div>
      <div class="toolbar__group">
        <button
          type="button"
          class="toolbar__action"
          [disabled]="!canSync()"
          title="Buscar alterações de todos os remotos"
          (click)="remote.checkNow()"
        >
          <app-icon name="refresh" [size]="18" /><span>Fetch</span>
        </button>
        <button
          type="button"
          class="toolbar__action"
          [disabled]="!canSync()"
          title="Trazer commits do upstream"
          (click)="actions.pull()"
        >
          <app-icon name="arrow-down" [size]="18" /><span>Pull</span>
          @if (behind()) {
            <span class="toolbar__count">{{ behind() }}</span>
          }
        </button>
        <button
          type="button"
          class="toolbar__action"
          [disabled]="!canSync()"
          title="Enviar commits ao remoto"
          (click)="actions.push()"
        >
          <app-icon name="arrow-up" [size]="18" /><span>Push</span>
          @if (ahead()) {
            <span class="toolbar__count">{{ ahead() }}</span>
          }
        </button>
      </div>
      <div class="toolbar__group">
        <button
          type="button"
          class="toolbar__action"
          [disabled]="!canWrite()"
          title="Criar branch a partir do HEAD"
          (click)="actions.createBranch()"
        >
          <app-icon name="branch-plus" [size]="18" /><span>Branch</span>
        </button>
      </div>
      <div class="toolbar__group">
        <button
          type="button"
          class="toolbar__action"
          [disabled]="!canWrite() || !store.changeCount()"
          title="Guardar as alterações"
          (click)="actions.stash()"
        >
          <app-icon name="archive" [size]="18" /><span>Stash</span>
        </button>
        <button
          type="button"
          class="toolbar__action"
          [disabled]="!canWrite() || !stashCount()"
          title="Aplicar o stash mais recente (ele continua na lista)"
          (click)="actions.stashApply()"
        >
          <app-icon name="archive-restore" [size]="18" /><span>Aplicar</span>
        </button>
      </div>
    </div>

    <div class="toolbar__end">
      <button
        type="button"
        class="icon-button"
        [title]="theme().label + ' — clique para trocar'"
        (click)="themeService.cycle()"
      >
        <app-icon [name]="theme().icon" />
        <span class="visually-hidden">Trocar tema. Atual: {{ theme().label }}</span>
      </button>
    </div>

    <ng-template #repoMenu>
      <div class="menu" cdkMenu>
        <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="actions.openRepository()">
          <app-icon name="folder-open" [size]="14" /> Abrir repositório…
        </button>
        <button
          class="menu__item"
          cdkMenuItem
          title="Põe na lista de repositórios todos os que estão na pasta escolhida e nas subpastas dela, só no primeiro nível."
          (cdkMenuItemTriggered)="actions.addRepositoryFolder()"
        >
          <app-icon name="folder-git" [size]="14" /> Adicionar pasta com vários repositórios…
        </button>
        <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="actions.cloneRepository()">
          <app-icon name="download" [size]="14" /> Clonar…
        </button>
        <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="actions.initRepository()">
          <app-icon name="folder-plus" [size]="14" /> Iniciar novo…
        </button>
        @if (repo()) {
          <div class="menu__separator"></div>
          <button
            class="menu__item"
            cdkMenuItem
            (cdkMenuItemTriggered)="actions.revealRepository()"
          >
            <app-icon name="external" [size]="14" /> Abrir pasta no gerenciador de arquivos
          </button>
          <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="store.close()">
            <app-icon name="close" [size]="14" /> Fechar repositório
          </button>
        }
        @if (otherRecents().length) {
          <div class="menu__separator"></div>
          <span class="eyebrow menu__label">Recentes</span>
          @for (recent of otherRecents(); track recent.path) {
            <button
              class="menu__item"
              cdkMenuItem
              [title]="recent.path"
              (cdkMenuItemTriggered)="actions.openRecent(recent.path)"
            >
              <app-icon name="folder-git" [size]="14" /> {{ recent.name }}
            </button>
          }
        }
      </div>
    </ng-template>

    <ng-template #branchMenu>
      <div class="menu" cdkMenu>
        <button class="menu__item" cdkMenuItem (cdkMenuItemTriggered)="actions.createBranch()">
          <app-icon name="branch-plus" [size]="14" /> Nova branch…
        </button>
        <div class="menu__separator"></div>
        @for (branch of store.localBranches(); track branch.name) {
          <button
            class="menu__item"
            cdkMenuItem
            [disabled]="branch.isCurrent"
            (cdkMenuItemTriggered)="actions.checkout(branch.name, 'local')"
          >
            <app-icon [name]="branch.isCurrent ? 'check' : 'branch'" [size]="14" />
            {{ branch.name }}
          </button>
        }
      </div>
    </ng-template>
  `,
})
export class Toolbar {
  protected readonly store = inject(RepositoryStore);
  protected readonly actions = inject(GitActions);
  protected readonly remote = inject(RemoteWatch);
  protected readonly themeService = inject(ThemeService);

  protected readonly repo = this.store.repo;
  protected readonly theme = computed(() => THEME[this.themeService.preference()]);
  protected readonly canWrite = computed(() => !!this.repo() && !this.actions.isBusy());
  protected readonly canSync = computed(
    () => this.canWrite() && (this.store.refs()?.remotes.length ?? 0) > 0,
  );
  protected readonly ahead = computed(() => this.store.status()?.ahead ?? 0);
  protected readonly behind = computed(() => this.store.status()?.behind ?? 0);
  protected readonly stashCount = computed(() => this.store.refs()?.stashes.length ?? 0);
  protected readonly otherRecents = computed(() =>
    this.store
      .recent()
      .filter((recent) => recent.path !== this.repo()?.path)
      .slice(0, 8),
  );
  protected readonly branchLabel = computed(() => {
    const repo = this.repo();
    if (!repo) return '—';
    return repo.currentBranch ?? `detached em ${repo.headSha?.slice(0, 7) ?? '?'}`;
  });
}
