import { inject, Injectable } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import { ConfirmDialog, ConfirmDialogData } from './confirm-dialog';
import { PromptDialog, PromptDialogData } from './prompt-dialog';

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
}
