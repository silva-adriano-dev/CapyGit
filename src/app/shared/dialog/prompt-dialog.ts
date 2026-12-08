import { Component, inject, signal } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';

export interface PromptDialogData {
  readonly title: string;
  readonly label: string;
  readonly confirmLabel: string;
  readonly placeholder?: string;
  readonly initialValue?: string;
  readonly hint?: string;
  /** Campo opcional: aceita confirmar vazio. */
  readonly optional?: boolean;
  /** Senha ou token: esconde o que é digitado e não remove espaços. */
  readonly secret?: boolean;
}

@Component({
  selector: 'app-prompt-dialog',
  template: `
    <form class="dialog" aria-labelledby="prompt-title" (submit)="confirm($event)">
      <h2 id="prompt-title" class="dialog__title">{{ data.title }}</h2>
      <label class="field">
        <span class="field__label">{{ data.label }}</span>
        <input
          class="field__input"
          [type]="data.secret ? 'password' : 'text'"
          [placeholder]="data.placeholder ?? ''"
          [value]="value()"
          (input)="value.set($any($event.target).value)"
          cdkFocusInitial
          spellcheck="false"
          autocomplete="off"
        />
      </label>
      @if (data.hint) {
        <p class="dialog__hint">{{ data.hint }}</p>
      }
      <div class="dialog__actions">
        <button type="button" class="button" (click)="ref.close(undefined)">Cancelar</button>
        <button type="submit" class="button button--primary" [disabled]="!canConfirm()">
          {{ data.confirmLabel }}
        </button>
      </div>
    </form>
  `,
})
export class PromptDialog {
  protected readonly data = inject<PromptDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<string>>(DialogRef);
  protected readonly value = signal(this.data.initialValue ?? '');

  protected canConfirm(): boolean {
    return this.data.optional === true || this.value().trim().length > 0;
  }

  protected confirm(event: Event): void {
    event.preventDefault();
    if (this.canConfirm()) this.ref.close(this.data.secret ? this.value() : this.value().trim());
  }
}
