import { Component, inject, signal } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';

export interface ProtectedPushDialogData {
  /** Branch local que vai ser enviada. */
  readonly branch: string;
  /** Branch de destino no remoto (ex.: develop), a que motivou a pergunta. */
  readonly target: string;
  /** `origin/develop`, ou `null` se a branch ainda não existe no remoto. */
  readonly upstream: string | null;
  readonly commits: number;
}

export interface ProtectedPushDialogResult {
  readonly confirmed: boolean;
  readonly dontAskAgain: boolean;
}

/** Confirma o push para uma branch sensível (develop, master…), com "Não perguntar novamente". */
@Component({
  selector: 'app-protected-push-dialog',
  styles: `
    .target {
      padding: 1px 6px;
      color: var(--capy-danger);
      font-weight: 700;
      font-family: var(--capy-font-mono);
      background: var(--capy-danger-soft);
      border-radius: 4px;
    }

    .check {
      display: flex;
      gap: 8px;
      align-items: center;
      color: var(--capy-text-muted);
      cursor: pointer;
    }
  `,
  template: `
    <div
      class="dialog"
      role="alertdialog"
      aria-labelledby="protected-title"
      aria-describedby="protected-message"
    >
      <h2 id="protected-title" class="dialog__title">
        Fazer push para <strong class="target">{{ data.target }}</strong>?
      </h2>
      <p id="protected-message" class="dialog__message">
        @if (data.upstream) {
          Você vai enviar {{ data.commits }} {{ data.commits === 1 ? 'commit' : 'commits' }} de
          <strong>{{ data.branch }}</strong> para
          <strong class="target">{{ data.upstream }}</strong>.
        } @else {
          Você vai publicar <strong>{{ data.branch }}</strong> criando
          <strong class="target">{{ data.target }}</strong> no remoto.
        }
        Confirme que é mesmo essa a branch de destino.
      </p>
      <label class="check">
        <input
          type="checkbox"
          [checked]="dontAsk()"
          (change)="dontAsk.set($any($event.target).checked)"
        />
        Não perguntar novamente para {{ data.target }}
      </label>
      <div class="dialog__actions">
        <button type="button" class="button" cdkFocusInitial (click)="close(false)">
          Cancelar
        </button>
        <button type="button" class="button button--danger" (click)="close(true)">
          Fazer push para {{ data.target }}
        </button>
      </div>
    </div>
  `,
})
export class ProtectedPushDialog {
  protected readonly data = inject<ProtectedPushDialogData>(DIALOG_DATA);
  private readonly ref = inject<DialogRef<ProtectedPushDialogResult>>(DialogRef);
  protected readonly dontAsk = signal(false);

  protected close(confirmed: boolean): void {
    // "Não perguntar" só vale se o push foi confirmado: cancelar não silencia nada.
    this.ref.close({ confirmed, dontAskAgain: confirmed && this.dontAsk() });
  }
}
