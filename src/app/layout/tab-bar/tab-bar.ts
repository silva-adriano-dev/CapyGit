import { Component, inject } from '@angular/core';
import { RepositoryStore } from '../../core/state/repository.store';
import { Icon } from '../../shared/icon/icon';
import { Logo } from '../../shared/logo/logo';

/** Uma aba por repositório aberto; várias abas simultâneas (R6) chegam na Fase 7. */
@Component({
  selector: 'app-tab-bar',
  imports: [Icon, Logo],
  styleUrl: './tab-bar.scss',
  template: `
    <div class="tab-bar__brand">
      <app-logo [size]="18" />
      <span>CapyGit</span>
    </div>
    <div class="tab-bar__tabs" role="tablist" aria-label="Repositórios abertos">
      <div class="tab-bar__tab" role="tab" aria-selected="true" [title]="store.repo()?.path ?? ''">
        <app-icon name="folder-git" [size]="14" />
        <span>{{ store.repo()?.name ?? 'Início' }}</span>
        @if (store.repo()) {
          <button
            type="button"
            class="icon-button tab-bar__close"
            title="Fechar repositório"
            (click)="store.close()"
          >
            <app-icon name="close" [size]="12" />
          </button>
        }
      </div>
    </div>
  `,
})
export class TabBar {
  protected readonly store = inject(RepositoryStore);
}
