import { BrowserWindow, dialog, type WebContents } from 'electron';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '../git/git-runner';
import { parseRemotes } from '../git/parsers';
import { normalizeGitUrl } from '../jenkins/jenkins-parse';
import type { RecentRepos } from './recent-repos';

/** Repositório no arquivo exportado: o caminho e os remotos servem para achá-lo na importação. */
export interface ExportedRepository {
  readonly nome: string;
  readonly caminho: string;
  readonly remotos: readonly string[];
}

/** Maior arquivo aceito na importação: uma lista de jobs nunca chega perto disso. */
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export async function remoteUrls(root: string): Promise<string[]> {
  const remotes = parseRemotes(await runGit(root, ['remote', '-v'], { quiet: true }));
  return [...new Set(remotes.map((remote) => remote.fetchUrl))];
}

/** Para cada repositório recente com itens, o nome, o caminho, os remotos e os itens. */
export async function collectRepositories<T>(
  recent: RecentRepos,
  read: (root: string) => Promise<T[]>,
): Promise<(ExportedRepository & { items: T[] })[]> {
  const repositories = [];
  for (const repo of recent.list()) {
    if (!existsSync(repo.path)) continue;
    try {
      const items = await read(repo.path);
      if (!items.length) continue;
      repositories.push({
        nome: repo.name,
        caminho: repo.path,
        remotos: await remoteUrls(repo.path),
        items,
      });
    } catch {
      // Pasta que deixou de ser repositório: fica de fora.
    }
  }
  return repositories;
}

function windowOf(sender: WebContents): BrowserWindow | null {
  return BrowserWindow.fromWebContents(sender);
}

/** Pergunta onde salvar e grava o JSON; `null` se a pessoa cancelar. */
export async function saveJson(
  sender: WebContents,
  title: string,
  fileName: string,
  near: string | undefined,
  content: unknown,
): Promise<string | null> {
  const window = windowOf(sender);
  const options = {
    title,
    defaultPath: join(near ?? '', '..', fileName),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  };
  const choice = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options);
  if (choice.canceled || !choice.filePath) return null;
  await writeFile(choice.filePath, `${JSON.stringify(content, null, 2)}\n`, 'utf8');
  return choice.filePath;
}

/** Pergunta qual arquivo abrir e devolve o JSON lido; `null` se a pessoa cancelar. */
export async function openJson(sender: WebContents, title: string): Promise<unknown> {
  const window = windowOf(sender);
  const options = {
    title,
    properties: ['openFile' as const],
    filters: [{ name: 'JSON', extensions: ['json'] }],
  };
  const choice = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  const path = choice.filePaths[0];
  if (choice.canceled || !path) return null;
  const content = await readFile(path);
  if (content.length > MAX_IMPORT_BYTES) throw new Error('Arquivo grande demais para importar.');
  try {
    return JSON.parse(content.toString('utf8')) as unknown;
  } catch {
    throw new Error('O arquivo escolhido não é um JSON válido.');
  }
}

/** Repositórios do arquivo importado, com a lista de itens ainda sem validar. */
export function importedRepositories(
  file: unknown,
  itemsKey: string,
): (ExportedRepository & { items: unknown; raw: Record<string, unknown> })[] {
  const list = (file as { repositorios?: unknown })?.repositorios;
  if (!Array.isArray(list)) {
    throw new Error('O arquivo não tem a lista "repositorios" de uma exportação do CapyGit.');
  }
  return list
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((item) => ({
      nome: typeof item['nome'] === 'string' ? item['nome'] : '?',
      caminho: typeof item['caminho'] === 'string' ? item['caminho'] : '',
      remotos: Array.isArray(item['remotos'])
        ? item['remotos'].filter((url): url is string => typeof url === 'string')
        : [],
      items: item[itemsKey],
      raw: item,
    }));
}

/** Repositório local conhecido, com os remotos já normalizados para comparar. */
export interface LocalRepository {
  readonly path: string;
  readonly remotes: ReadonlySet<string>;
}

export async function localRepositories(recent: RecentRepos): Promise<LocalRepository[]> {
  const locals: LocalRepository[] = [];
  for (const repo of recent.list()) {
    if (!existsSync(repo.path)) continue;
    try {
      locals.push({
        path: repo.path,
        remotes: new Set((await remoteUrls(repo.path)).map(normalizeGitUrl)),
      });
    } catch {
      // Pasta que deixou de ser repositório.
    }
  }
  return locals;
}

/**
 * O repositório local que corresponde ao do arquivo: pelo remoto (a pasta pode ser outra em
 * outro computador) ou, sem remoto em comum, pelo mesmo caminho.
 */
export function findLocal(
  entry: ExportedRepository,
  locals: readonly LocalRepository[],
): LocalRepository | null {
  const urls = entry.remotos.map(normalizeGitUrl);
  return (
    locals.find((local) => urls.some((url) => local.remotes.has(url))) ??
    locals.find((local) => local.path === entry.caminho) ??
    null
  );
}
