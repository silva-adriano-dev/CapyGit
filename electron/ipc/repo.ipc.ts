import { BrowserWindow, dialog, shell, type IpcMainInvokeEvent } from 'electron';
import type { OpenRepoResult } from '../../shared/types';
import * as git from '../services/git/git-service';
import { dontAskPushTo, readProjectSettings } from '../services/repo/project-settings';
import type { RecentRepos } from '../services/repo/recent-repos';
import { findRepositories } from '../services/repo/repo-folder';
import type { RepoRegistry } from '../services/repo/repo-registry';
import { cloneUrl, refName, text } from '../utils/validate';
import { progressReporter } from './emit';
import { handle } from './handle';

interface RepoIpcDependencies {
  readonly registry: RepoRegistry;
  readonly recent: RecentRepos;
}

export function registerRepoIpc({ registry, recent }: RepoIpcDependencies): void {
  const openRoot = async (path: string): Promise<OpenRepoResult> => {
    const root = await git.findRepositoryRoot(path);
    if (!root) return { kind: 'not-repository', path };
    registry.add(root);
    recent.touch(root);
    return { kind: 'opened', repo: await git.readRepoInfo(root) };
  };

  handle('repo:open', async (_request, event) => {
    const folder = await pickFolder(event, 'Abrir repositório');
    return folder ? openRoot(folder) : { kind: 'cancelled' };
  });

  // Recentes: o caminho vem da lista que o próprio main gravou; se sumiu do disco, falha ao abrir.
  handle('repo:openPath', async (request) => {
    const path = text(request?.path, 'caminho');
    if (!recent.list().some((repo) => repo.path === path))
      throw new Error('Repositório não está na lista de recentes');
    return openRoot(path);
  });

  handle('repo:init', async (request, event) => {
    const requested = request?.path;
    const known =
      typeof requested === 'string' && (await git.findRepositoryRoot(requested)) === null;
    const folder = known
      ? requested
      : await pickFolder(event, 'Escolha a pasta do novo repositório');
    if (!folder) return { kind: 'cancelled' };
    await git.initRepository(folder);
    return openRoot(folder);
  });

  handle('repo:clone', async (request, event) => {
    const url = cloneUrl(request?.url);
    const parent = await pickFolder(event, 'Clonar dentro de qual pasta?');
    if (!parent) return { kind: 'cancelled' };
    const progress = progressReporter('Clonando');
    try {
      return await openRoot(await git.cloneRepository(parent, url, progress.onStderr));
    } finally {
      progress.done();
    }
  });

  handle('repo:addFolder', async (_request, event) => {
    const folder = await pickFolder(event, 'Escolha a pasta com os repositórios');
    if (!folder) return { kind: 'cancelled' };
    const found = findRepositories(folder);
    const before = recent.list().length;
    for (const path of found) recent.add(path);
    const list = recent.list();
    return { kind: 'added', found: found.length, added: list.length - before, recent: list };
  });

  handle('repo:recent', async () => recent.list());
  handle('repo:forgetRecent', async (request) => recent.forget(text(request?.path, 'caminho')));
  handle('repo:info', async (request) => git.readRepoInfo(registry.require(request?.repoId)));
  handle('repo:close', async (request) => registry.remove(registry.require(request?.repoId)));
  handle('repo:settings', async (request) =>
    readProjectSettings(registry.require(request?.repoId)),
  );
  handle('repo:settingsDontAskPush', async (request) =>
    dontAskPushTo(registry.require(request?.repoId), refName(request?.target, 'branch')),
  );
  handle('repo:reveal', async (request) => {
    await shell.openPath(registry.require(request?.repoId));
  });
}

async function pickFolder(event: IpcMainInvokeEvent, title: string): Promise<string | null> {
  const window = BrowserWindow.fromWebContents(event.sender);
  const options = { title, properties: ['openDirectory', 'createDirectory'] as const };
  const result = window
    ? await dialog.showOpenDialog(window, { ...options, properties: [...options.properties] })
    : await dialog.showOpenDialog({ ...options, properties: [...options.properties] });
  return result.canceled ? null : (result.filePaths[0] ?? null);
}
