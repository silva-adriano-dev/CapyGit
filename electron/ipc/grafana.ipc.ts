import { shell } from 'electron';
import type { GrafanaConfigInput, GrafanaQuery, GrafanaService } from '../../shared/types';
import type { GrafanaConfigStore } from '../services/grafana/grafana-config';
import type { GrafanaService as GrafanaClient } from '../services/grafana/grafana-service';
import {
  readGrafanaIgnored,
  readGrafanaServices,
  readJenkinsJobs,
  addFoundGrafanaServices,
  upsertGrafanaService,
  writeGrafanaIgnored,
  writeGrafanaServices,
} from '../services/repo/project-settings';
import type { RepoRegistry } from '../services/repo/repo-registry';
import { refName, text, ValidationError } from '../utils/validate';
import { handle } from './handle';

interface GrafanaIpcDependencies {
  readonly registry: RepoRegistry;
  readonly config: GrafanaConfigStore;
  readonly grafana: GrafanaClient;
}

function configInput(request: Partial<GrafanaConfigInput> | undefined): GrafanaConfigInput {
  const password = request?.password;
  return {
    url: text(request?.url, 'endereço do Grafana'),
    user: text(request?.user, 'usuário', { allowEmpty: true }),
    password: typeof password === 'string' && password ? text(password, 'senha') : undefined,
  };
}

function finite(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ValidationError(`Valor inválido em ${field}`);
  }
  return value;
}

function queryInput(request: Partial<GrafanaQuery> | undefined): GrafanaQuery {
  const search = request?.search;
  const level = request?.level;
  if (typeof search === 'string' && search.length > 500) {
    throw new ValidationError('Busca longa demais');
  }
  const start = finite(request?.start, 'início');
  const end = finite(request?.end, 'fim');
  if (end < start) throw new ValidationError('O fim do período vem antes do início');
  return {
    datasource: text(request?.datasource, 'fonte'),
    query: text(request?.query, 'consulta'),
    search: typeof search === 'string' ? search : undefined,
    level: level === 'error' || level === 'warn' ? level : null,
    start,
    end,
    limit: finite(request?.limit, 'limite'),
  };
}

function serviceInput(value: unknown): GrafanaService {
  const service = value as Partial<GrafanaService> | undefined;
  const jenkinsJob = service?.jenkinsJob;
  return {
    branch: refName(service?.branch, 'branch'),
    name: text(service?.name, 'nome').trim(),
    datasource: text(service?.datasource, 'fonte'),
    query: text(service?.query, 'consulta').trim(),
    jenkinsJob: typeof jenkinsJob === 'string' && jenkinsJob ? text(jenkinsJob, 'job') : null,
    // Gravado pela interface é sempre escolha da pessoa.
    origin: 'manual',
  };
}

export function registerGrafanaIpc({ registry, config, grafana }: GrafanaIpcDependencies): void {
  handle('grafana:config', async () => config.view());
  handle('grafana:saveConfig', async (request) => config.save(configInput(request)));
  handle('grafana:test', async (request) => grafana.test(configInput(request)));

  handle('grafana:services', async (request) => {
    const root = registry.require(request?.repoId);
    const branch = refName(request?.branch, 'branch');
    if (!grafana.isConfigured()) return { kind: 'unconfigured' };
    const all = await readGrafanaServices(root);
    const services = all.filter((service) => service.branch === branch);
    const jobs = (await readJenkinsJobs(root))
      .filter((job) => job.branch === branch && job.visible)
      .map((job) => job.job);
    try {
      const { found, pending } = await grafana.suggest(
        branch,
        jobs,
        services,
        await readGrafanaIgnored(root),
      );
      if (found.length) {
        // Relê antes de gravar: uma escolha feita durante a busca não pode se perder.
        // Nunca troca uma escolha da pessoa; um automático só pelo novo do mesmo job.
        const fresh = await readGrafanaServices(root);
        const merged = addFoundGrafanaServices(fresh, found);
        if (JSON.stringify(merged) !== JSON.stringify(fresh))
          await writeGrafanaServices(root, merged);
      }
      return {
        kind: 'ok',
        services: addFoundGrafanaServices(services, found),
        pending,
      };
    } catch (error) {
      return {
        kind: 'unreachable',
        message: error instanceof Error ? error.message : String(error),
        services,
      };
    }
  });

  handle('grafana:datasources', async () => grafana.datasources());
  handle('grafana:labels', async (request) => grafana.labels(text(request?.datasource, 'fonte')));
  handle('grafana:labelValues', async (request) =>
    grafana.labelValues(text(request?.datasource, 'fonte'), text(request?.label, 'rótulo')),
  );

  handle('grafana:saveService', async (request) => {
    const root = registry.require(request?.repoId);
    const service = serviceInput(request?.service);
    await writeGrafanaServices(
      root,
      upsertGrafanaService(await readGrafanaServices(root), service),
    );
    // Escolher um serviço para um job antes marcado como "sem logs" desfaz a marca.
    if (service.jenkinsJob) {
      const ignored = await readGrafanaIgnored(root);
      if (ignored.includes(service.jenkinsJob))
        await writeGrafanaIgnored(
          root,
          ignored.filter((job) => job !== service.jenkinsJob),
        );
    }
  });

  handle('grafana:removeService', async (request) => {
    const root = registry.require(request?.repoId);
    const branch = refName(request?.branch, 'branch');
    const name = text(request?.name, 'nome');
    const services = await readGrafanaServices(root);
    const removed = services.find((item) => item.branch === branch && item.name === name);
    if (!removed) return;
    await writeGrafanaServices(
      root,
      services.filter((item) => item !== removed),
    );
    // Sem isso, a busca automática acharia o mesmo serviço de novo na próxima vez.
    if (removed.jenkinsJob)
      await writeGrafanaIgnored(root, [...(await readGrafanaIgnored(root)), removed.jenkinsJob]);
  });

  handle('grafana:ignoreJob', async (request) => {
    const root = registry.require(request?.repoId);
    const job = text(request?.jenkinsJob, 'job');
    await writeGrafanaIgnored(root, [...(await readGrafanaIgnored(root)), job]);
  });

  handle('grafana:query', async (request) => grafana.query(queryInput(request)));

  handle('grafana:open', async (request) => {
    const url = grafana.explore(queryInput(request));
    if (!url.startsWith(config.view().url)) throw new Error('Endereço fora do Grafana configurado');
    await shell.openExternal(url);
  });
}
