import { Component, inject } from '@angular/core';
import { AppInfoStore } from '../../core/app-info/app-info.store';
import { GitActions } from '../../core/state/git-actions';
import { RepositoryStore } from '../../core/state/repository.store';
import { relativeDate } from '../../shared/format/format';
import { Icon } from '../../shared/icon/icon';
import { IconName } from '../../shared/icon/icons';
import { Logo } from '../../shared/logo/logo';

interface StartAction {
  readonly title: string;
  readonly description: string;
  readonly icon: IconName;
  readonly run: (actions: GitActions) => Promise<void>;
}

const START_ACTIONS: readonly StartAction[] = [
  {
    title: 'Abrir repositório',
    description: 'Escolha uma pasta com um repositório Git.',
    icon: 'folder-open',
    run: (actions) => actions.openRepository(),
  },
  {
    title: 'Adicionar pasta',
    description:
      'Põe na lista todos os repositórios de uma pasta e das subpastas dela (só o primeiro nível).',
    icon: 'folder-git',
    run: (actions) => actions.addRepositoryFolder(),
  },
  {
    title: 'Clonar',
    description: 'A partir de uma URL HTTPS ou SSH.',
    icon: 'download',
    run: (actions) => actions.cloneRepository(),
  },
  {
    title: 'Iniciar novo',
    description: 'Crie um repositório vazio numa pasta.',
    icon: 'folder-plus',
    run: (actions) => actions.initRepository(),
  },
];

@Component({
  selector: 'app-welcome',
  imports: [Icon, Logo],
  styleUrl: './welcome.scss',
  template: `
    <section class="welcome" aria-labelledby="welcome-title">
      <app-logo class="welcome__logo" [size]="88" />
      <h1 id="welcome-title">Bem-vindo ao CapyGit</h1>
      <p class="welcome__subtitle">Abra, clone ou crie um repositório para começar.</p>

      @switch (appInfo.gitAvailability()) {
        @case ('missing') {
          <p class="welcome__alert" role="alert">
            O Git não foi encontrado. Instale o Git 2.30 ou mais recente e reinicie o CapyGit.
          </p>
        }
        @case ('outdated') {
          <p class="welcome__alert" role="alert">
            Seu Git ({{ appInfo.info()?.git?.version }}) é antigo. O CapyGit precisa da versão 2.30
            ou mais recente.
          </p>
        }
      }

      <div class="welcome__actions">
        @for (action of startActions; track action.title) {
          <button
            type="button"
            class="welcome__card"
            [disabled]="!canUseGit() || actions.isBusy()"
            (click)="action.run(actions)"
          >
            <span class="welcome__card-icon"><app-icon [name]="action.icon" [size]="20" /></span>
            <span class="welcome__card-title">{{ action.title }}</span>
            <span class="welcome__card-text">{{ action.description }}</span>
          </button>
        }
      </div>

      <div class="welcome__recent">
        <span class="eyebrow">Recentes</span>
        @if (store.recent().length) {
          <ul class="welcome__recent-list">
            @for (recent of store.recent(); track recent.path) {
              <li>
                <button
                  type="button"
                  class="welcome__recent-item"
                  [title]="recent.path"
                  (click)="actions.openRecent(recent.path)"
                >
                  <app-icon name="folder-git" [size]="16" />
                  <span class="welcome__recent-name">{{ recent.name }}</span>
                  <span class="welcome__recent-path">{{ recent.path }}</span>
                  <span class="welcome__recent-date">{{
                    relativeDate(recent.openedAt / 1000)
                  }}</span>
                </button>
                <button
                  type="button"
                  class="icon-button icon-button--small"
                  title="Remover dos recentes"
                  (click)="actions.forgetRecent(recent.path)"
                >
                  <app-icon name="close" [size]="13" />
                </button>
              </li>
            }
          </ul>
        } @else {
          <div class="empty-state">
            <app-icon name="history" [size]="22" />
            <p>Os repositórios que você abrir aparecerão aqui.</p>
          </div>
        }
      </div>
    </section>
  `,
})
export class Welcome {
  protected readonly appInfo = inject(AppInfoStore);
  protected readonly store = inject(RepositoryStore);
  protected readonly actions = inject(GitActions);
  protected readonly startActions = START_ACTIONS;
  protected readonly relativeDate = relativeDate;

  protected canUseGit(): boolean {
    const availability = this.appInfo.gitAvailability();
    return availability === 'ok' || availability === 'outdated';
  }
}
