import { inject, Injectable } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import { ChoiceDialog, ChoiceDialogData } from './choice-dialog';
import { ConfirmDialog, ConfirmDialogData } from './confirm-dialog';
import { PromptDialog, PromptDialogData } from './prompt-dialog';
import { TagDialog, TagDialogData, TagDialogResult } from './tag-dialog';

@Injectable({ providedIn: 'root' })
export class DialogService {
  private readonly dialog = inject(Dialog);

  async confirm(data: ConfirmDialogData): Promise<boolean> {
    const ref = this.dialog.open<boolean, ConfirmDialogData>(ConfirmDialog, {
      data,
      panelClass: 'dialog-panel',
    });
    return (await firstValueFrom(ref.closed)) === true;
  }

  /** Devolve o texto digitado, ou `undefined` se o usuário cancelar. */
  async prompt(data: PromptDialogData): Promise<string | undefined> {
    const ref = this.dialog.open<string, PromptDialogData>(PromptDialog, {
      data,
      panelClass: 'dialog-panel',
    });
    return firstValueFrom(ref.closed);
  }

  /** Devolve o `id` da opção escolhida, ou `undefined` se o usuário cancelar. */
  async choose<T extends string>(data: ChoiceDialogData<T>): Promise<T | undefined> {
    const ref = this.dialog.open<T, ChoiceDialogData<T>>(ChoiceDialog, {
      data,
      panelClass: 'dialog-panel',
    });
    return firstValueFrom(ref.closed);
  }

  /** Nome, mensagem e envio de uma tag nova; `undefined` se o usuário cancelar. */
  async tag(data: TagDialogData): Promise<TagDialogResult | undefined> {
    const ref = this.dialog.open<TagDialogResult, TagDialogData>(TagDialog, {
      data,
      panelClass: 'dialog-panel',
    });
    return firstValueFrom(ref.closed);
  }
}
