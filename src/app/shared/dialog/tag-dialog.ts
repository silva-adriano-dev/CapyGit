import { Component, computed, inject, signal } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';

export interface TagDialogData {
  /** O que vai receber a tag, para o título (ex.: "main" ou "a1b2c3d"). */
  readonly target: string;
  /** Tags que já existem: o nome não pode repetir. */
  readonly existing: readonly string[];
  /** Sem remote, a opção de enviar não aparece. */
  readonly canPush: boolean;
}

export interface TagDialogResult {
  readonly name: string;
  /** Vazio: tag leve. Preenchido: tag anotada. */
  readonly message: string;
  readonly push: boolean;
}

/** Pede o nome da tag, uma mensagem opcional (tag anotada) e se deve enviá-la ao remoto. */
@Component({
  selector: 'app-tag-dialog',
  styles: `
    .check {
      display: flex;
      gap: 8px;
      align-items: center;
      color: var(--capy-text);
      cursor: pointer;
    }

    .error {
      margin: 0;
      color: var(--capy-danger);
      font-size: 12px;
    }
  `,
  template: `
    <form class="dialog" aria-labelledby="tag-title" (submit)="confirm($event)">
      <h2 id="tag-title" class="dialog__title">Nova tag em {{ data.target }}</h2>
      <label class="field">
        <span class="field__label">Nome da tag</span>
        <input
          class="field__input mono"
          placeholder="v1.0.0"
          [value]="name()"
          (input)="name.set($any($event.target).value)"
          cdkFocusInitial
          spellcheck="false"
          autocomplete="off"
        />
      </label>
      @if (error(); as error) {
        <p class="error" role="alert">{{ error }}</p>
      }
      <label class="field">
        <span class="field__label">Mensagem (opcional)</span>
        <textarea
          class="field__input"
          rows="3"
          placeholder="Com mensagem, a tag é anotada: guarda autor, data e a descrição."
          [value]="message()"
          (input)="message.set($any($event.target).value)"
        ></textarea>
      </label>
      @if (data.canPush) {
        <label class="check">
          <input
            type="checkbox"
            [checked]="push()"
            (change)="push.set($any($event.target).checked)"
          />
          Enviar a tag para o remoto depois de criar
        </label>
      }
      <div class="dialog__actions">
        <button type="button" class="button" (click)="ref.close(undefined)">Cancelar</button>
        <button type="submit" class="button button--primary" [disabled]="!valid()">
          {{ message().trim() ? 'Criar tag anotada' : 'Criar tag' }}
        </button>
      </div>
    </form>
  `,
})
export class TagDialog {
  protected readonly data = inject<TagDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<TagDialogResult>>(DialogRef);
  protected readonly name = signal('');
  protected readonly message = signal('');
  protected readonly push = signal(false);

  protected readonly error = computed(() => tagNameError(this.name().trim(), this.data.existing));
  protected readonly valid = computed(() => this.name().trim().length > 0 && !this.error());

  protected confirm(event: Event): void {
    event.preventDefault();
    if (!this.valid()) return;
    this.ref.close({
      name: this.name().trim(),
      message: this.message().trim(),
      push: this.data.canPush && this.push(),
    });
  }
}

/** Erros comuns de nome, avisados enquanto digita; o Git confere o resto ao criar. */
export function tagNameError(name: string, existing: readonly string[]): string | null {
  if (!name) return null;
  if (existing.includes(name)) return `Já existe uma tag chamada ${name}.`;
  if (/\s/.test(name)) return 'O nome não pode ter espaços.';
  if (/[~^:?*[\\]|\.\.|@\{/.test(name)) return 'O nome não pode ter ~ ^ : ? * [ \\ .. nem @{.';
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.'))
    return 'O nome não pode começar com - ou / nem terminar com / ou ponto.';
  if (name.endsWith('.lock')) return 'O nome não pode terminar com .lock.';
  return null;
}
