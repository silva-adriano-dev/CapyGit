import { inject, Injectable } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import type { ChoiceDialogData } from './choice-dialog';
import type { ConfirmDialogData } from './confirm-dialog';
import type { PromptDialogData } from './prompt-dialog';
import type { ProtectedPushDialogData, ProtectedPushDialogResult } from './protected-push-dialog';
import type { TagDialogData, TagDialogResult } from './tag-dialog';
import type { JenkinsLogDialogData } from '../../features/jenkins/jenkins-log-dialog';
import type { GrafanaServiceDialogData } from '../../features/grafana/grafana-service-dialog';

@Injectable({ providedIn: 'root' })
export class DialogService {
  private readonly dialog = inject(Dialog);

  /** Os diálogos são carregados sob demanda: ficam fora do pacote inicial do app. */
  async confirm(data: ConfirmDialogData): Promise<boolean> {
    const { ConfirmDialog } = await import('./confirm-dialog');
    const ref = this.dialog.open<boolean, ConfirmDialogData>(ConfirmDialog, {
      data,
      panelClass: 'dialog-panel',
    });
    return (await firstValueFrom(ref.closed)) === true;
  }

  /** Devolve o texto digitado, ou `undefined` se o usuário cancelar. */
  async prompt(data: PromptDialogData): Promise<string | undefined> {
    const { PromptDialog } = await import('./prompt-dialog');
    const ref = this.dialog.open<string, PromptDialogData>(PromptDialog, {
      data,
      panelClass: 'dialog-panel',
    });
    return firstValueFrom(ref.closed);
  }

  /** Devolve o `id` da opção escolhida, ou `undefined` se o usuário cancelar. */
  async choose<T extends string>(data: ChoiceDialogData<T>): Promise<T | undefined> {
    const { ChoiceDialog } = await import('./choice-dialog');
    const ref = this.dialog.open<T, ChoiceDialogData<T>>(ChoiceDialog, {
      data,
      panelClass: 'dialog-panel',
    });
    return firstValueFrom(ref.closed);
  }

  /** Nome, mensagem e envio de uma tag nova; `undefined` se o usuário cancelar. */
  async tag(data: TagDialogData): Promise<TagDialogResult | undefined> {
    const { TagDialog } = await import('./tag-dialog');
    const ref = this.dialog.open<TagDialogResult, TagDialogData>(TagDialog, {
      data,
      panelClass: 'dialog-panel',
    });
    return firstValueFrom(ref.closed);
  }

  /** Endereço, usuário e API token do Jenkins. */
  async jenkinsConfig(): Promise<void> {
    const { JenkinsConfigDialog } = await import('../../features/jenkins/jenkins-config-dialog');
    const ref = this.dialog.open(JenkinsConfigDialog, { panelClass: 'dialog-panel' });
    await firstValueFrom(ref.closed);
  }

  /** Liga à mão um job do Jenkins a uma branch remota. */
  async jenkinsAddJob(): Promise<void> {
    const { JenkinsAddJobDialog } = await import('../../features/jenkins/jenkins-add-job-dialog');
    const ref = this.dialog.open(JenkinsAddJobDialog, { panelClass: 'dialog-panel' });
    await firstValueFrom(ref.closed);
  }

  /** Console de um build do Jenkins, acompanhando ao vivo enquanto roda. */
  async jenkinsLog(data: JenkinsLogDialogData): Promise<void> {
    const { JenkinsLogDialog } = await import('../../features/jenkins/jenkins-log-dialog');
    const ref = this.dialog.open(JenkinsLogDialog, { data, panelClass: 'dialog-panel' });
    await firstValueFrom(ref.closed);
  }

  /** Todos os jobs do repositório: quais aparecem e os últimos builds de cada um. */
  async jenkinsManage(): Promise<void> {
    const { JenkinsManageDialog } = await import('../../features/jenkins/jenkins-manage-dialog');
    const ref = this.dialog.open(JenkinsManageDialog, { panelClass: 'dialog-panel' });
    await firstValueFrom(ref.closed);
  }

  /** Endereço, usuário e senha do Grafana. */
  async grafanaConfig(): Promise<void> {
    const { GrafanaConfigDialog } = await import('../../features/grafana/grafana-config-dialog');
    const ref = this.dialog.open(GrafanaConfigDialog, { panelClass: 'dialog-panel' });
    await firstValueFrom(ref.closed);
  }

  /** Escolha do serviço do Loki cujos logs uma aba "Grafana · branch" mostra. */
  async grafanaService(data: GrafanaServiceDialogData): Promise<void> {
    const { GrafanaServiceDialog } = await import('../../features/grafana/grafana-service-dialog');
    const ref = this.dialog.open(GrafanaServiceDialog, { data, panelClass: 'dialog-panel' });
    await firstValueFrom(ref.closed);
  }

  /** Confirmação de push para branch protegida; cancelar ou fechar conta como não. */
  async protectedPush(data: ProtectedPushDialogData): Promise<ProtectedPushDialogResult> {
    const { ProtectedPushDialog } = await import('./protected-push-dialog');
    const ref = this.dialog.open<ProtectedPushDialogResult, ProtectedPushDialogData>(
      ProtectedPushDialog,
      { data, panelClass: 'dialog-panel' },
    );
    return (await firstValueFrom(ref.closed)) ?? { confirmed: false, dontAskAgain: false };
  }
}
