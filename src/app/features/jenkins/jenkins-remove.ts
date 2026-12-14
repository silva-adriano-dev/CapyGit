import type { JenkinsJob } from '../../../../shared/types';
import { errorMessage } from '../../core/api/capygit-api';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import { DialogService } from '../../shared/dialog/dialog.service';
import { JenkinsStore } from './jenkins.store';

/** Exclui o job da lista do repositório, manual ou automático, depois de confirmar. */
export async function removeJenkinsJob(
  job: JenkinsJob,
  dialogs: DialogService,
  jenkins: JenkinsStore,
  notifications: NotificationsStore,
): Promise<void> {
  const automatic = job.origin === 'automatic';
  const confirmed = await dialogs.confirm({
    title: 'Excluir o job da lista?',
    message:
      `O job ${job.name} deixa de aparecer neste repositório. Nada muda no Jenkins.` +
      (automatic
        ? ' Como foi achado automaticamente, ele não volta sozinho: para tê-lo de novo, adicione manualmente.'
        : ''),
    confirmLabel: 'Excluir',
    danger: true,
  });
  if (!confirmed) return;
  try {
    await jenkins.removeJob(job.name);
  } catch (error) {
    notifications.show('error', errorMessage(error));
  }
}
