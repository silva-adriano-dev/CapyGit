import { BrowserWindow, dialog, shell } from 'electron';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { JenkinsConfigInput, SavedJenkinsJob } from '../../shared/types';
import { runGit } from '../services/git/git-runner';
import { parseRemotes } from '../services/git/parsers';
import type { JenkinsConfigStore } from '../services/jenkins/jenkins-config';
import { splitJobs } from '../services/jenkins/jenkins-parse';
import { mergeDetected, type JenkinsService } from '../services/jenkins/jenkins-service';
import {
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
    const repositories = [];
    for (const repo of recent.list()) {
      if (!existsSync(repo.path)) continue;
      try {
        const jobs = await readJenkinsJobs(repo.path);
        if (!jobs.length) continue;
        const remotes = await remotesOf(repo.path);
        repositories.push({
          nome: repo.name,
          caminho: repo.path,
          remotos: [...new Set(remotes.map((remote) => remote.fetchUrl))],
          jobs: jobs.map((job) => ({
            job: job.job,
            branch: job.branch,
            origem: job.origin === 'manual' ? 'manual' : 'automatico',
            exibir: job.visible,
          })),
        });
      } catch {
        // Pasta que deixou de ser repositório: fica de fora.
      }
    }
    const window = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: 'Exportar jobs do Jenkins',
      defaultPath: join(recent.list()[0]?.path ?? '', '..', 'capygit-jenkins.json'),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    };
    const choice = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options);
    if (choice.canceled || !choice.filePath) return null;
    const content = {
      exportadoEm: new Date().toISOString(),
      jenkins: config.view().url,
      repositorios: repositories,
    };
    await writeFile(choice.filePath, `${JSON.stringify(content, null, 2)}\n`, 'utf8');
    return {
      path: choice.filePath,
      repositories: repositories.length,
      jobs: repositories.reduce((total, repo) => total + repo.jobs.length, 0),
    };
  });

  handle('jenkins:open', async (request) => {
    const url = text(request?.url, 'endereço');
    if (!jenkins.isJenkinsUrl(url)) throw new Error('Endereço fora do Jenkins configurado');
    await shell.openExternal(url);
  });
}
