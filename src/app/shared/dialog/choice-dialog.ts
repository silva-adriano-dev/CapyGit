import { Component, inject } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';

export interface ChoiceOption<T extends string = string> {
  readonly id: T;
  readonly label: string;
  /** Explica a consequência da opção. */
  readonly description: string;
  readonly danger?: boolean;
  /** A opção recomendada fica em destaque e recebe o foco. */
  readonly recommended?: boolean;
}

export interface ChoiceDialogData<T extends string = string> {
  readonly title: string;
  readonly message: string;
  /** Itens listados abaixo da mensagem (ex.: arquivos em conflito). */
  readonly details?: readonly string[];
  readonly options: readonly ChoiceOption<T>[];
}

/** Pergunta o que fazer, com uma opção por botão e "Cancelar" sempre disponível. */
@Component({
  selector: 'app-choice-dialog',
  styles: `
    .choices {
      display: grid;
      gap: 8px;
      margin: 4px 0;
    }

    .choice {
      display: grid;
      gap: 2px;
      padding: 10px 12px;
      color: var(--capy-text);
      font: inherit;
      text-align: left;
      background: var(--capy-surface);
      border: 1px solid var(--capy-border);
      border-radius: 8px;
      cursor: pointer;

      &:hover,
      &:focus-visible {
        border-color: var(--capy-accent);
      }

      strong {
        font-weight: 600;
      }

      span {
        color: var(--capy-text-muted);
        font-size: 11.5px;
      }
    }

    .choice--recommended {
      border-color: color-mix(in srgb, var(--capy-accent) 60%, var(--capy-border));
    }

    .choice--danger strong {
      color: var(--capy-danger);
    }

    .details {
      max-height: 120px;
      margin: 0;
      padding-left: 20px;
      overflow: auto;
      color: var(--capy-text-muted);
    }
  `,
  template: `
    <div class="dialog" role="alertdialog" aria-labelledby="choice-title">
      <h2 id="choice-title" class="dialog__title">{{ data.title }}</h2>
      <p class="dialog__message">{{ data.message }}</p>
      @if (data.details?.length) {
        <ul class="details mono">
          @for (item of data.details; track item) {
            <li>{{ item }}</li>
          }
        </ul>
      }
      <div class="choices">
        @for (option of data.options; track option.id) {
          <button
            type="button"
            class="choice"
            [class.choice--recommended]="option.recommended"
            [class.choice--danger]="option.danger"
            [attr.cdkFocusInitial]="option.recommended ? '' : null"
            (click)="ref.close(option.id)"
          >
            <strong>{{ option.label }}</strong>
            <span>{{ option.description }}</span>
          </button>
        }
      </div>
      <div class="dialog__actions">
        <!-- Sem opção recomendada (ex.: só a perigosa), o foco começa em Cancelar: Enter não apaga nada. -->
        <button
          type="button"
          class="button"
          [attr.cdkFocusInitial]="hasRecommended ? null : ''"
          (click)="ref.close(undefined)"
        >
          Cancelar
        </button>
      </div>
    </div>
  `,
})
export class ChoiceDialog {
  protected readonly data = inject<ChoiceDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<string>>(DialogRef);
  protected readonly hasRecommended = this.data.options.some((option) => option.recommended);
}
