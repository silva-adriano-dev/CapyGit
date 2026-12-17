import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { runGit } from '../services/git/git-runner';
import type { GrafanaConfigStore } from '../services/grafana/grafana-config';
import type { JenkinsConfigStore } from '../services/jenkins/jenkins-config';
import {
  findLocal,
  importedRepositories,
  localRepositories,
  openJson,
  remoteUrls,
  saveJson,
  type LocalRepository,
} from '../services/repo/list-transfer';
import {
  mergeImportedSettings,
  parseGrafanaServices,
  parseJenkinsJobs,
  readSettingsFile,
  writeSettingsFile,
} from '../services/repo/project-settings';
import type { RecentRepos } from '../services/repo/recent-repos';
import { handle } from './handle';

interface TransferIpcDependencies {
  readonly recent: RecentRepos;
  readonly jenkinsConfig: JenkinsConfigStore;
  readonly grafanaConfig: GrafanaConfigStore;
}

const FORMAT = 'capygit-projetos';

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Configuração do repositório no arquivo importado. O formato atual traz o `capygit.json`
 * inteiro em `configuracao`; os antigos traziam só `jobs` (Jenkins) ou `servicos` (Grafana).
 */
function importedSettings(raw: Record<string, unknown>): Record<string, unknown> {
  if (raw['configuracao'] !== undefined) return asObject(raw['configuracao']);
  const settings: Record<string, unknown> = {};
  if (Array.isArray(raw['jobs'])) settings['jenkins'] = { jobs: raw['jobs'] };
  if (Array.isArray(raw['servicos']))
    settings['grafana'] = {
      servicos: raw['servicos'],
      ...(Array.isArray(raw['ignorados']) ? { ignorados: raw['ignorados'] } : {}),
    };
  return settings;
}

/** A pasta existe e é a raiz de um repositório Git. */
async function isRepositoryRoot(path: string): Promise<boolean> {
  if (!path || !existsSync(path)) return false;
  try {
    const top = (await runGit(path, ['rev-parse', '--show-toplevel'], { quiet: true })).trim();
    return resolve(top) === resolve(path);
  } catch {
    return false;
  }
}

export function registerTransferIpc({
  recent,
  jenkinsConfig,
  grafanaConfig,
}: TransferIpcDependencies): void {
  handle('projects:export', async (_request, event) => {
    const repositories = [];
    let jenkinsJobs = 0;
    let grafanaServices = 0;
    // Todos os repositórios da lista, inclusive os sem Jenkins ou Grafana: a lista vai inteira.
    for (const repo of recent.list()) {
      let remotos: string[] = [];
      let configuracao: Record<string, unknown> = {};
      if (existsSync(repo.path)) {
        try {
          remotos = await remoteUrls(repo.path);
          configuracao = await readSettingsFile(repo.path);
        } catch {
          // Pasta que deixou de ser repositório: vai só com o nome e o caminho.
        }
      }
      jenkinsJobs += parseJenkinsJobs(asObject(configuracao['jenkins'])['jobs']).length;
      grafanaServices += parseGrafanaServices(asObject(configuracao['grafana'])['servicos']).length;
      repositories.push({ nome: repo.name, caminho: repo.path, remotos, configuracao });
    }
    const path = await saveJson(
      event.sender,
      'Exportar repositórios e configurações',
      'capygit-projetos.json',
      recent.list()[0]?.path,
      {
        formato: FORMAT,
        versao: 2,
        exportadoEm: new Date().toISOString(),
        // Só os endereços: senhas e tokens nunca saem do cofre do sistema.
        jenkins: jenkinsConfig.view().url,
        grafana: grafanaConfig.view().url,
        repositorios: repositories,
      },
    );
    if (!path) return null;
    return { path, repositories: repositories.length, jenkinsJobs, grafanaServices };
  });

  handle('projects:import', async (_request, event) => {
    const file = await openJson(event.sender, 'Importar repositórios e configurações');
    if (file === null) return null;
    const entries = importedRepositories(file, 'configuracao');
    const locals: LocalRepository[] = await localRepositories(recent);
    const notFound: string[] = [];
    let repositories = 0;
    let added = 0;
    let jenkinsJobs = 0;
    let grafanaServices = 0;
    for (const entry of entries) {
      let local = findLocal(entry, locals);
      // Fora da lista, mas a pasta existe neste computador: entra na lista de repositórios.
      if (!local && (await isRepositoryRoot(entry.caminho))) {
        recent.add(entry.caminho);
        local = { path: entry.caminho, remotes: new Set() };
        locals.push(local);
        added++;
      }
      if (!local) {
        notFound.push(entry.nome);
        continue;
      }
      const incoming = importedSettings(entry.raw);
      if (Object.keys(incoming).length) {
        await writeSettingsFile(
          local.path,
          mergeImportedSettings(await readSettingsFile(local.path), incoming),
        );
      }
      jenkinsJobs += parseJenkinsJobs(asObject(incoming['jenkins'])['jobs']).length;
      grafanaServices += parseGrafanaServices(asObject(incoming['grafana'])['servicos']).length;
      repositories++;
    }
    return { repositories, added, jenkinsJobs, grafanaServices, notFound };
  });
}
