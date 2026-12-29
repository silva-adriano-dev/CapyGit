import { Component, computed, inject, signal } from '@angular/core';
import { DialogRef } from '@angular/cdk/dialog';
import { errorMessage } from '../api/capygit-api';
import { AppInfoStore } from '../app-info/app-info.store';
import { UpdateStore } from './update.store';

/** Versão nova encontrada: o que vem nela e o botão para baixar e instalar. */
@Component({
  selector: 'app-update-dialog',
  styles: `
    .dialog {
      width: 460px;
      gap: 14px;
    }

    .versions {
      margin: 0;
      color: var(--capy-text-muted);
      font-size: 12px;
    }

    .versions strong {
      color: var(--capy-accent);
      font-family: var(--capy-font-mono);
    }

    .label {
      margin: 0 0 8px;
      color: var(--capy-text-faint);
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }

    ul {
      display: grid;
      gap: 7px;
      max-height: 240px;
      margin: 0;
      padding: 0;
      overflow: auto;
      list-style: none;
    }

    li {
      position: relative;
      padding-left: 16px;
      color: var(--capy-text-muted);
      line-height: 1.45;

      &::before {
        position: absolute;
        top: 0.55em;
        left: 2px;
        width: 5px;
        height: 5px;
        content: '';
        background: var(--capy-accent);
        border-radius: 50%;
      }
    }

    .hint {
      margin: 0;
      color: var(--capy-text-faint);
      font-size: 11px;
      line-height: 1.45;
    }

    .progress {
      display: grid;
      gap: 6px;
      font-size: 12px;
    }

    .bar {
      height: 6px;
      overflow: hidden;
      background: var(--capy-border);
      border-radius: 3px;
    }

    .bar span {
      display: block;
      height: 100%;
      background: var(--capy-accent);
      transition: width 0.2s;
    }

    .error {
      margin: 0;
      padding: 8px 10px;
      font-size: 11.5px;
      color: var(--capy-danger);
      background: var(--capy-danger-soft);
      border-radius: var(--capy-radius);
    }
  `,
  template: `
    <div class="dialog" role="dialog" aria-labelledby="update-title">
      <h2 id="update-title" class="dialog__title">Atualização disponível</h2>
      @if (version(); as version) {
        <p class="versions">
          CapyGit <strong>{{ version }}</strong> · você está na {{ appInfo.info()?.version }}
        </p>
      }
      <section>
        <p class="label">O que tem nesta versão</p>
        @if (changes().length) {
          <ul>
            @for (change of changes(); track $index) {
              <li>{{ change }}</li>
            }
          </ul>
        } @else {
          <p class="hint">A página da versão não trouxe a lista de novidades.</p>
        }
      </section>
      @if (downloading(); as downloading) {
        <div class="progress" aria-live="polite">
          <span>Baixando… {{ downloading.percent }}%</span>
          <div class="bar"><span [style.width.%]="downloading.percent"></span></div>
        </div>
      } @else if (installing()) {
        <p class="hint" aria-live="polite">Abrindo o instalador; o CapyGit fecha e abre de novo.</p>
      } @else {
        <p class="hint">
          O arquivo é baixado do GitHub e conferido antes de instalar. O CapyGit fecha durante a
          instalação e abre de novo já atualizado.
        </p>
      }
      @if (error(); as error) {
        <p class="error">{{ error }}</p>
      }
      <div class="dialog__actions">
        <button type="button" class="button" [disabled]="busy()" (click)="ref.close()">
          Agora não
        </button>
        <button
          type="button"
          class="button button--primary"
          cdkFocusInitial
          [disabled]="busy()"
          (click)="install()"
        >
          {{ busy() ? 'Baixando…' : 'Baixar e instalar' }}
        </button>
      </div>
    </div>
  `,
})
export class UpdateDialog {
  protected readonly ref = inject(DialogRef);
  protected readonly appInfo = inject(AppInfoStore);
  private readonly updates = inject(UpdateStore);

  private readonly offer = this.updates.available();
  protected readonly version = computed(
    () => this.updates.available()?.version ?? this.offer?.version,
  );
  protected readonly changes = computed(
    () => this.updates.available()?.changes ?? this.offer?.changes ?? [],
  );
  protected readonly downloading = computed(() => {
    const state = this.updates.current();
    return state?.kind === 'downloading' ? state : null;
  });
  protected readonly installing = computed(() => this.updates.current()?.kind === 'ready');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async install(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.updates.install();
    } catch (error) {
      this.error.set(errorMessage(error));
      this.busy.set(false);
    }
  }
}
