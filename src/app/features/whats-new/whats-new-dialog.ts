import { Component, inject } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Logo } from '../../shared/logo/logo';
import type { ReleaseNotes } from './release-notes';

export interface WhatsNewDialogData {
  readonly version: string;
  readonly notes: ReleaseNotes | undefined;
}

/** Boas-vindas na primeira instalação e novidades depois de cada atualização. */
@Component({
  selector: 'app-whats-new-dialog',
  imports: [Logo],
  styles: `
    .dialog {
      width: 460px;
      gap: 16px;
      padding: 24px;
    }

    .hero {
      display: grid;
      justify-items: center;
      gap: 6px;
      text-align: center;
    }

    .name {
      margin: 6px 0 0;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }

    .version {
      padding: 2px 10px;
      color: var(--capy-accent);
      font-family: var(--capy-font-mono);
      font-size: 11.5px;
      font-weight: 600;
      background: color-mix(in srgb, var(--capy-accent) 12%, transparent);
      border-radius: 999px;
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
      max-height: 220px;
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

    .dedication {
      margin: 0;
      padding: 12px 14px;
      color: var(--capy-text);
      font-style: italic;
      text-align: center;
      background: color-mix(in srgb, var(--capy-accent) 7%, transparent);
      border: 1px solid color-mix(in srgb, var(--capy-accent) 25%, transparent);
      border-radius: var(--capy-radius);
    }

    .dialog__actions {
      justify-content: center;
    }
  `,
  template: `
    <div class="dialog" role="dialog" aria-labelledby="whats-new-title">
      <div class="hero">
        <app-logo [size]="72" />
        <h2 id="whats-new-title" class="name">CapyGit</h2>
        <span class="version">versão {{ data.version }}</span>
      </div>

      @if (data.notes; as notes) {
        <section>
          <p class="label">O que mudou</p>
          <ul>
            @for (change of notes.changes; track $index) {
              <li>{{ change }}</li>
            }
          </ul>
        </section>
      }

      <p class="dedication">Ao meu querido amigo Javeiro Gustavo M.</p>

      <div class="dialog__actions">
        <button type="button" class="button button--primary" cdkFocusInitial (click)="ref.close()">
          Começar
        </button>
      </div>
    </div>
  `,
})
export class WhatsNewDialog {
  protected readonly data = inject<WhatsNewDialogData>(DIALOG_DATA);
  protected readonly ref = inject(DialogRef);
}
