import { inject, Injectable } from '@angular/core';
import { CAPYGIT_API, errorMessage } from '../api/capygit-api';
import { NotificationsStore } from '../notifications/notifications.store';
import { GrafanaStore } from '../../features/grafana/grafana.store';
import { JenkinsStore } from '../../features/jenkins/jenkins.store';
import { RepositoryStore } from './repository.store';

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * Exportar e importar a lista de repositórios com tudo o que cada um tem salvo (jobs do
 * Jenkins, serviços do Grafana, branches protegidas). Senhas e tokens nunca vão no arquivo.
 */
@Injectable({ providedIn: 'root' })
export class ProjectsTransfer {
  private readonly api = inject(CAPYGIT_API);
  private readonly notifications = inject(NotificationsStore);
  private readonly repository = inject(RepositoryStore);
  private readonly jenkins = inject(JenkinsStore);
  private readonly grafana = inject(GrafanaStore);

  async exportAll(): Promise<void> {
    try {
      const result = await this.api.invoke('projects:export');
      if (!result) return;
      this.notifications.show(
        'success',
        `${plural(result.repositories, 'repositório exportado', 'repositórios exportados')} ` +
          `(${plural(result.jenkinsJobs, 'job do Jenkins', 'jobs do Jenkins')}, ` +
          `${plural(result.grafanaServices, 'serviço do Grafana', 'serviços do Grafana')}) para ${result.path}`,
      );
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }

  async importAll(): Promise<void> {
    try {
      const result = await this.api.invoke('projects:import');
      if (!result) return;
      const added = result.added
        ? ` ${plural(result.added, 'entrou', 'entraram')} na lista de repositórios.`
        : '';
      const missing = result.notFound.length
        ? ` Não encontrados neste computador: ${result.notFound.join(', ')}.`
        : '';
      this.notifications.show(
        result.repositories ? 'success' : 'info',
        `${plural(result.repositories, 'repositório atualizado', 'repositórios atualizados')} ` +
          `(${plural(result.jenkinsJobs, 'job do Jenkins', 'jobs do Jenkins')}, ` +
          `${plural(result.grafanaServices, 'serviço do Grafana', 'serviços do Grafana')}).${added}${missing}`,
      );
      await this.repository.loadRecent();
      await Promise.all([this.jenkins.refresh(), this.grafana.reloadAll()]);
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }
}
