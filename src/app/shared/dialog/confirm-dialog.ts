import { Component, inject } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';

export interface ConfirmDialogData {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  /** Ação destrutiva: botão vermelho e o foco começa em Cancelar. */
  readonly danger?: boolean;
  /** Itens listados abaixo da mensagem (ex.: os arquivos afetados). */
  readonly details?: readonly string[];
}

@Component({
  selector: 'app-confirm-dialog',
  styles: `
    .details {
      max-height: 140px;
      margin: 0;
      padding-left: 20px;
      overflow: auto;
      color: var(--capy-text-muted);
      font-size: 11.5px;
    }
  `,
  template: `
    <div
      class="dialog"
      role="alertdialog"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-message"
    >
      <h2 id="confirm-title" class="dialog__title">{{ data.title }}</h2>
      <p id="confirm-message" class="dialog__message">{{ data.message }}</p>
      @if (data.details?.length) {
        <ul class="details mono">
          @for (item of data.details; track $index) {
            <li>{{ item }}</li>
          }
        </ul>
      }
      <div class="dialog__actions">
        @if (data.danger) {
          <button type="button" class="button" cdkFocusInitial (click)="ref.close(false)">
            Cancelar
          </button>
          <button type="button" class="button button--danger" (click)="ref.close(true)">
            {{ data.confirmLabel }}
          </button>
        } @else {
          <button type="button" class="button" (click)="ref.close(false)">Cancelar</button>
          <button
            type="button"
            class="button button--primary"
            cdkFocusInitial
            (click)="ref.close(true)"
          >
            {{ data.confirmLabel }}
          </button>
        }
      </div>
    </div>
  `,
})
export class ConfirmDialog {
  protected readonly data = inject<ConfirmDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
}
