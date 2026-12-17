import { shell } from 'electron';
import type { JenkinsConfigInput, SavedJenkinsJob } from '../../shared/types';
import { runGit } from '../services/git/git-runner';
import { parseRemotes } from '../services/git/parsers';
import type { JenkinsConfigStore } from '../services/jenkins/jenkins-config';
import { splitJobs } from '../services/jenkins/jenkins-parse';
import { mergeDetected, type JenkinsService } from '../services/jenkins/jenkins-service';
import {
  collectRepositories,
  findLocal,
  importedRepositories,
  localRepositories,
  openJson,
  saveJson,
} from '../services/repo/list-transfer';
import {
  parseJenkinsJobs,
  readJenkinsIgnored,
  readJenkinsJobs,
  writeJenkinsIgnored,
  writeJenkinsJobs,
} from '../services/repo/project-settings';
import type { RecentRepos } from '../services/repo/recent-repos';
import type { RepoRegistry } from '../services/repo/repo-registry';
import { refName, text } from '../utils/validate';
import { handle } from './handle';

interface JenkinsIpcDependencies {
  readonly registry: RepoRegistry;
  readonly recent: RecentRepos;
  readonly config: JenkinsConfigStore;
  readonly jenkins: JenkinsService;
}

function configInput(request: Partial<JenkinsConfigInput> | undefined): JenkinsConfigInput {
  const token = request?.token;
  return {
    url: text(request?.url, 'endereço do Jenkins'),
    user: text(request?.user, 'usuário', { allowEmpty: true }),
    token: typeof token === 'string' && token.trim() ? text(token, 'API token') : undefined,
  };
}

/** Remotos do repositório; leitura silenciosa, porque roda a cada 10 s. */
async function remotesOf(root: string) {
  return parseRemotes(await runGit(root, ['remote', '-v'], { quiet: true }));
}

const sameJobs = (a: readonly SavedJenkinsJob[], b: readonly SavedJenkinsJob[]) =>
  JSON.stringify(a) === JSON.stringify(b);

export function registerJenkinsIpc({
  registry,
  recent,
  config,
  jenkins,
}: JenkinsIpcDependencies): void {
  handle('jenkins:config', async () => config.view());
  handle('jenkins:saveConfig', async (request) => config.save(configInput(request)));
  handle('jenkins:test', async (request) => jenkins.test(configInput(request)));

  handle('jenkins:status', async (request) => {
    const root = registry.require(request?.repoId);
    const remotes = await remotesOf(root);
    const saved = await readJenkinsJobs(root);
    const result = await jenkins.status(
      remotes.flatMap((remote) => [remote.fetchUrl, remote.pushUrl]),
      remotes.map((remote) => remote.name),
      saved,
      await readJenkinsIgnored(root),
    );
    // Os detectados ficam no arquivo do projeto junto com os manuais. Relê o arquivo antes de
    // gravar: um job adicionado durante a consulta não pode se perder.
    const fresh = await readJenkinsJobs(root);
    const { merged } = mergeDetected(fresh, result.detected);
    if (!sameJobs(fresh, merged)) await writeJenkinsJobs(root, merged);
    return result.status;
  });

  handle('jenkins:saved', async (request) => {
    const root = registry.require(request?.repoId);
    return jenkins.savedJobs(await readJenkinsJobs(root));
  });

  handle('jenkins:addJob', async (request) => {
    const root = registry.require(request?.repoId);
    const branch = refName(request?.branch, 'branch');
    const inputs = splitJobs(text(request?.job, 'job'));
    if (!inputs.length) throw new Error('Informe o nome do job como aparece no Jenkins.');
    const saved = [...(await readJenkinsJobs(root))];
    const added: string[] = [];
    const failed: { job: string; message: string }[] = [];
    for (const input of inputs) {
      try {
        // Valida contra a lista já com os anteriores: repetidos na mesma entrada são recusados.
        const job = await jenkins.validateNewJob(input, saved);
        saved.push({ job, branch, origin: 'manual', visible: true });
        added.push(job);
      } catch (error) {
        failed.push({
          job: input,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (added.length) {
      await writeJenkinsJobs(root, saved);
      // Adicionar à mão um job que tinha sido excluído o tira dos ignorados.
      const ignored = await readJenkinsIgnored(root);
      if (ignored.some((name) => added.includes(name)))
        await writeJenkinsIgnored(
          root,
          ignored.filter((name) => !added.includes(name)),
        );
    }
    return { added, failed };
  });

  handle('jenkins:removeJob', async (request) => {
    const root = registry.require(request?.repoId);
    const job = text(request?.job, 'job');
    const saved = await readJenkinsJobs(root);
    const removed = saved.find((item) => item.job === job);
    if (!removed) return;
    await writeJenkinsJobs(
      root,
      saved.filter((item) => item.job !== job),
    );
    // Um automático excluído voltaria na próxima consulta: fica na lista de ignorados.
    if (removed.origin === 'automatic')
      await writeJenkinsIgnored(root, [...(await readJenkinsIgnored(root)), job]);
  });

  handle('jenkins:setVisible', async (request) => {
    const root = registry.require(request?.repoId);
    const job = text(request?.job, 'job');
    const visible = request?.visible === true;
    const saved = await readJenkinsJobs(root);
    if (!saved.some((item) => item.job === job)) throw new Error(`Job fora da lista: ${job}`);
    await writeJenkinsJobs(
      root,
      saved.map((item) => (item.job === job ? { ...item, visible } : item)),
    );
  });

  handle('jenkins:runs', async (request) => jenkins.runs(text(request?.jobUrl, 'endereço')));
  handle('jenkins:log', async (request) => jenkins.log(text(request?.buildUrl, 'endereço')));

  handle('jenkins:export', async (_request, event) => {
    const repositories = (await collectRepositories(recent, readJenkinsJobs)).map(
      ({ items, ...repo }) => ({
        ...repo,
        jobs: items.map((job) => ({
          job: job.job,
          branch: job.branch,
          origem: job.origin === 'manual' ? 'manual' : 'automatico',
          exibir: job.visible,
        })),
      }),
    );
    const path = await saveJson(
      event.sender,
      'Exportar jobs do Jenkins',
      'capygit-jenkins.json',
      recent.list()[0]?.path,
      {
        exportadoEm: new Date().toISOString(),
        jenkins: config.view().url,
        repositorios: repositories,
      },
    );
    if (!path) return null;
    return {
      path,
      repositories: repositories.length,
      jobs: repositories.reduce((total, repo) => total + repo.jobs.length, 0),
    };
  });

  handle('jenkins:import', async (_request, event) => {
    const file = await openJson(event.sender, 'Importar jobs do Jenkins');
    if (file === null) return null;
    const entries = importedRepositories(file, 'jobs');
    const locals = await localRepositories(recent);
    const notFound: string[] = [];
    let repositories = 0;
    let items = 0;
    for (const entry of entries) {
      const jobs = parseJenkinsJobs(entry.items);
      if (!jobs.length) continue;
      const local = findLocal(entry, locals);
      if (!local) {
        notFound.push(entry.nome);
        continue;
      }
      const saved = await readJenkinsJobs(local.path);
      const names = new Set(jobs.map((job) => job.job));
      await writeJenkinsJobs(local.path, [...saved.filter((job) => !names.has(job.job)), ...jobs]);
      // Um job importado deixa de estar entre os excluídos.
      const ignored = await readJenkinsIgnored(local.path);
      if (ignored.some((name) => names.has(name)))
        await writeJenkinsIgnored(
          local.path,
          ignored.filter((name) => !names.has(name)),
        );
      repositories++;
      items += jobs.length;
    }
    return { repositories, items, notFound };
  });

  handle('jenkins:open', async (request) => {
    const url = text(request?.url, 'endereço');
    if (!jenkins.isJenkinsUrl(url)) throw new Error('Endereço fora do Jenkins configurado');
    await shell.openExternal(url);
  });
}
