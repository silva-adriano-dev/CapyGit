import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import type {
  CheckoutKind,
  Commit,
  CommitDetail,
  CommitMessage,
  ConflictInfo,
  ConflictSide,
  DiffTarget,
  FileContent,
  RepoInfo,
  RepoRefs,
  RepoState,
  ResetMode,
  StatusResult,
} from '../../../shared/types';
import { looksBinary, MAX_FILE_BYTES, readWorkingFile } from '../repo/working-files';
import { GitError, runGit } from './git-runner';
import {
  BRANCH_FORMAT,
  FIELD,
  LOG_FORMAT,
  parseBranches,
  parseLog,
  parseNameStatus,
  parseRemotes,
  parseStashes,
  parseStatus,
  parseTags,
  STASH_FORMAT,
  TAG_FORMAT,
} from './parsers';

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** Devolve a raiz do working tree, ou `null` se a pasta não estiver dentro de um repositório. */
export async function findRepositoryRoot(path: string): Promise<string | null> {
  try {
    return (await runGit(path, ['rev-parse', '--show-toplevel'])).trim() || null;
  } catch {
    return null;
  }
}

export async function initRepository(path: string): Promise<void> {
  await runGit(path, ['init']);
}

export async function cloneRepository(
  parentDir: string,
  url: string,
  onStderr: (chunk: string) => void,
): Promise<string> {
  const name = repositoryNameFromUrl(url);
  await runGit(parentDir, ['clone', '--progress', '--', url, name], { onStderr });
  return join(parentDir, name);
}

export function repositoryNameFromUrl(url: string): string {
  const last =
    url
      .replace(/[/\\]+$/, '')
      .split(/[/:\\]/)
      .pop() ?? '';
  return last.replace(/\.git$/, '') || 'repositorio';
}

export async function readRepoInfo(root: string): Promise<RepoInfo> {
  const [branch, head, gitDir] = await Promise.all([
    runGit(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowedExitCodes: [0, 1] }),
    runGit(root, ['rev-parse', '-q', '--verify', 'HEAD'], { allowedExitCodes: [0, 1] }),
    runGit(root, ['rev-parse', '--absolute-git-dir']),
  ]);
  const currentBranch = branch.trim() || null;
  return {
    id: root,
    path: root,
    name: basename(root),
    currentBranch,
    isDetached: currentBranch === null,
    headSha: head.trim() || null,
    state: detectState(gitDir.trim()),
  };
}

function detectState(gitDir: string): RepoState {
  const has = (entry: string) => existsSync(join(gitDir, entry));
  if (has('rebase-merge') || has('rebase-apply')) return 'rebasing';
  if (has('MERGE_HEAD')) return 'merging';
  if (has('CHERRY_PICK_HEAD')) return 'cherry-picking';
  if (has('REVERT_HEAD')) return 'reverting';
  return 'clean';
}

export async function readLog(root: string, skip: number, limit: number): Promise<Commit[]> {
  try {
    const output = await runGit(root, [
      'log',
      // `--exclude` só vale para o `--all` que vem depois dele.
      '--exclude=refs/stash',
      '--all',
      '--date-order',
      '--decorate=full',
      `--format=${LOG_FORMAT}`,
      `--skip=${skip}`,
      `-n${limit}`,
    ]);
    return parseLog(output);
  } catch (error) {
    if (error instanceof GitError && /does not have any commits/.test(error.message)) return [];
    throw error;
  }
}

export async function readStatus(root: string): Promise<StatusResult> {
  return parseStatus(
    await runGit(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']),
  );
}

export async function readRefs(root: string): Promise<RepoRefs> {
  const [branches, tags, remotes, stashes] = await Promise.all([
    runGit(root, ['for-each-ref', `--format=${BRANCH_FORMAT}`, 'refs/heads', 'refs/remotes']),
    runGit(root, ['for-each-ref', '--sort=-creatordate', `--format=${TAG_FORMAT}`, 'refs/tags']),
    runGit(root, ['remote', '-v']),
    runGit(root, ['stash', 'list', `--format=${STASH_FORMAT}`]),
  ]);
  return {
    branches: parseBranches(branches),
    tags: parseTags(tags),
    remotes: parseRemotes(remotes),
    stashes: parseStashes(stashes),
  };
}

export async function readCommitDetail(root: string, sha: string): Promise<CommitDetail> {
  const format = ['%H', '%P', '%an', '%ae', '%at', '%s', '%D', '%cn', '%ce', '%ct', '%b'].join(
    '%x1f',
  );
  const header = await runGit(root, ['show', '-s', '--decorate=full', `--format=${format}`, sha]);
  const fields = header.split(FIELD);
  const [commit] = parseLog(fields.slice(0, 7).join(FIELD));
  const base = commit.parents[0] ?? EMPTY_TREE;
  const files = parseNameStatus(
    await runGit(root, ['diff', '--name-status', '-M', '-z', base, sha]),
  );
  // Stash com arquivos não rastreados: eles ficam no terceiro pai e entram como novos.
  const untracked = await stashUntrackedCommit(root, commit.parents);
  if (untracked) {
    const known = new Set(files.map((file) => file.path));
    const extra = parseNameStatus(
      await runGit(root, ['diff', '--name-status', '-z', EMPTY_TREE, untracked]),
    ).filter((file) => !known.has(file.path));
    files.push(...extra);
  }
  return {
    ...commit,
    committerName: fields[7],
    committerEmail: fields[8],
    commitDate: Number(fields[9]),
    body: (fields[10] ?? '').trim(),
    files,
  };
}

export async function readDiff(
  root: string,
  target: DiffTarget,
  path: string,
  oldPath?: string,
): Promise<string> {
  const paths = oldPath ? [oldPath, path] : [path];
  if (target.kind === 'commit') {
    const parents = (await runGit(root, ['rev-list', '--parents', '-n1', target.sha]))
      .trim()
      .split(' ');
    const base = parents[1] ?? EMPTY_TREE;
    const diff = await runGit(root, ['diff', '--no-color', '-M', base, target.sha, '--', ...paths]);
    if (diff) return diff;
    const untracked = await stashUntrackedCommit(root, parents.slice(1));
    return untracked
      ? runGit(root, ['diff', '--no-color', EMPTY_TREE, untracked, '--', ...paths])
      : diff;
  }
  if (target.untracked) {
    return runGit(root, ['diff', '--no-color', '--no-index', '--', nullDevice(), path], {
      allowedExitCodes: [0, 1],
    });
  }
  const staged = target.staged ? ['--cached'] : [];
  return runGit(root, ['diff', '--no-color', '-M', ...staged, '--', ...paths]);
}

/** Conteúdo do arquivo no commit, no index (preparado) ou na working tree. */
export async function readFileAt(
  root: string,
  target: DiffTarget,
  path: string,
): Promise<FileContent> {
  if (target.kind === 'working' && !target.staged) return readWorkingFile(root, path);
  let spec = target.kind === 'commit' ? `${target.sha}:${path}` : `:${path}`;
  let size = await runGit(root, ['cat-file', '-s', spec]).then(Number, () => null);
  if (size === null && target.kind === 'commit') {
    // Arquivo não rastreado guardado num stash: fica no terceiro pai.
    const parents = (await runGit(root, ['rev-list', '--parents', '-n1', target.sha]))
      .trim()
      .split(' ')
      .slice(1);
    const untracked = await stashUntrackedCommit(root, parents);
    if (untracked) {
      spec = `${untracked}:${path}`;
      size = await runGit(root, ['cat-file', '-s', spec]).then(Number, () => null);
    }
  }
  if (size === null || Number.isNaN(size)) return { kind: 'missing' };
  if (size > MAX_FILE_BYTES) return { kind: 'tooLarge', size };
  const content = await runGit(root, ['cat-file', '-p', spec]);
  return looksBinary(content) ? { kind: 'binary' } : { kind: 'text', content };
}

function nullDevice(): string {
  return process.platform === 'win32' ? 'NUL' : '/dev/null';
}

export async function readLastCommitMessage(root: string): Promise<CommitMessage> {
  const output = await runGit(root, ['log', '-1', '--format=%s%x1f%b']);
  const [summary, description] = output.split(FIELD);
  return { summary: summary.trim(), description: (description ?? '').trim() };
}

export async function stage(root: string, paths: readonly string[]): Promise<void> {
  await runGit(root, ['add', '-A', '--', ...paths]);
}

export async function unstage(root: string, paths: readonly string[]): Promise<void> {
  const hasHead = (
    await runGit(root, ['rev-parse', '-q', '--verify', 'HEAD'], { allowedExitCodes: [0, 1] })
  ).trim();
  if (hasHead) await runGit(root, ['restore', '--staged', '--', ...paths]);
  else await runGit(root, ['rm', '--cached', '-r', '-q', '--', ...paths]);
}

export async function discard(
  root: string,
  tracked: readonly string[],
  untracked: readonly string[],
): Promise<void> {
  if (tracked.length) await runGit(root, ['restore', '--worktree', '--', ...tracked]);
  if (untracked.length) await runGit(root, ['clean', '-f', '-q', '--', ...untracked]);
}

export async function commit(root: string, message: CommitMessage, amend: boolean): Promise<void> {
  const description = message.description.trim() ? ['-m', message.description] : [];
  await runGit(root, [
    'commit',
    ...(amend ? ['--amend'] : []),
    '-m',
    message.summary,
    ...description,
  ]);
}

export async function checkout(root: string, ref: string, kind: CheckoutKind): Promise<void> {
  if (kind === 'commit') {
    await runGit(root, ['switch', '--detach', ref]);
    return;
  }
  if (kind === 'remote') {
    const localName = ref.split('/').slice(1).join('/');
    const exists = await runGit(root, ['rev-parse', '-q', '--verify', `refs/heads/${localName}`], {
      allowedExitCodes: [0, 1],
    });
    await runGit(root, exists.trim() ? ['switch', localName] : ['switch', '--track', ref]);
    return;
  }
  await runGit(root, ['switch', ref]);
}

export async function createBranch(
  root: string,
  name: string,
  startPoint: string | undefined,
  checkoutAfter: boolean,
): Promise<void> {
  await runGit(root, ['check-ref-format', '--branch', name]);
  const start = startPoint ? [startPoint] : [];
  await runGit(root, checkoutAfter ? ['switch', '-c', name, ...start] : ['branch', name, ...start]);
}

export async function deleteBranch(root: string, name: string, force: boolean): Promise<void> {
  await runGit(root, ['branch', force ? '-D' : '-d', '--', name]);
}

/** Com `message` cria uma tag anotada; sem ela, uma tag leve. */
export async function createTag(
  root: string,
  name: string,
  sha: string,
  message?: string,
): Promise<void> {
  await runGit(root, ['check-ref-format', `refs/tags/${name}`]);
  const annotated = message?.trim() ? ['-a', '-m', message.trim()] : [];
  await runGit(root, ['tag', ...annotated, '--', name, sha]);
}

export async function deleteTag(root: string, name: string): Promise<void> {
  await runGit(root, ['tag', '-d', name]);
}

export async function cherryPick(root: string, sha: string): Promise<void> {
  await runGit(root, ['cherry-pick', sha]);
}

export async function revert(root: string, sha: string): Promise<void> {
  await runGit(root, ['revert', '--no-edit', sha]);
}

export async function reset(root: string, sha: string, mode: ResetMode): Promise<void> {
  await runGit(root, ['reset', `--${mode}`, sha]);
}

// `core.editor=true` aceita a mensagem padrão sem abrir editor (não há terminal no app).
const NO_EDITOR = ['-c', 'core.editor=true'];

/**
 * Merge de `ref` na branch atual. Com conflitos o Git sai com erro e o repositório fica em merge.
 * Sempre cria o commit de merge (`--no-ff`): mesmo quando daria para só avançar a branch, a
 * árvore mostra de onde os commits vieram (ex.: hotfix mesclada na develop).
 */
export async function merge(root: string, ref: string): Promise<void> {
  await runGit(root, [...NO_EDITOR, 'merge', '--no-ff', '--no-edit', ref]);
}

/** Rebase de `branch` (ou da branch atual) sobre `onto`. Com `branch`, o Git faz checkout dela antes. */
export async function rebase(root: string, onto: string, branch?: string): Promise<void> {
  await runGit(root, [...NO_EDITOR, 'rebase', onto, ...(branch ? [branch] : [])]);
}

/** Move uma branch que não está em uso para outro commit (`git branch -f`). */
export async function moveBranch(root: string, name: string, target: string): Promise<void> {
  await runGit(root, ['branch', '-f', name, target]);
}

const CONTINUE_ARGS: Readonly<Record<Exclude<RepoState, 'clean'>, string[]>> = {
  merging: ['commit', '--no-edit'],
  rebasing: ['rebase', '--continue'],
  'cherry-picking': ['cherry-pick', '--continue'],
  reverting: ['revert', '--continue'],
};
const ABORT_ARGS: Readonly<Record<Exclude<RepoState, 'clean'>, string[]>> = {
  merging: ['merge', '--abort'],
  rebasing: ['rebase', '--abort'],
  'cherry-picking': ['cherry-pick', '--abort'],
  reverting: ['revert', '--abort'],
};

/** Estágios que o Git guarda para um arquivo em conflito: 1 = base, 2 = atual, 3 = recebida. */
async function conflictStages(root: string, path: string): Promise<Set<string>> {
  const output = await runGit(root, ['ls-files', '-u', '-z', '--', path]);
  return new Set(
    output
      .split('\0')
      .filter(Boolean)
      .map((entry) => entry.split('\t')[0].split(' ')[2]),
  );
}

const INCOMING_HEADS = ['MERGE_HEAD', 'REBASE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'];

export async function conflictInfo(root: string, path: string): Promise<ConflictInfo> {
  const stages = await conflictStages(root, path);
  let theirsName: string | null = null;
  for (const head of INCOMING_HEADS) {
    const sha = (
      await runGit(root, ['rev-parse', '-q', '--verify', head], { allowedExitCodes: [0, 1] })
    ).trim();
    if (!sha) continue;
    const name = (
      await runGit(root, ['name-rev', '--name-only', '--exclude=refs/tags/*', sha], {
        allowedExitCodes: [0, 128],
      })
    ).trim();
    theirsName = name && name !== 'undefined' ? name.replace(/^remotes\//, '') : sha.slice(0, 7);
    break;
  }
  return { oursExists: stages.has('2'), theirsExists: stages.has('3'), theirsName };
}

/** Fica com a versão inteira de um lado; se ela não existe (arquivo apagado ali), apaga o arquivo. */
export async function resolveWithSide(
  root: string,
  path: string,
  side: ConflictSide,
): Promise<void> {
  const stages = await conflictStages(root, path);
  if (!stages.has(side === 'ours' ? '2' : '3')) {
    await runGit(root, ['rm', '-q', '--', path]);
    return;
  }
  await runGit(root, ['checkout', `--${side}`, '--', path]);
  await runGit(root, ['add', '--', path]);
}

/** Conclui o merge/rebase/cherry-pick/revert em andamento depois de resolver os conflitos. */
export async function continueOperation(root: string): Promise<void> {
  const { state } = await readRepoInfo(root);
  if (state === 'clean') return;
  await runGit(root, [...NO_EDITOR, ...CONTINUE_ARGS[state]]);
}

/** Desiste da operação em andamento e volta ao estado de antes dela. */
export async function abortOperation(root: string): Promise<void> {
  const { state } = await readRepoInfo(root);
  if (state === 'clean') return;
  await runGit(root, ABORT_ARGS[state]);
}

export async function stashPush(
  root: string,
  message: string | undefined,
  includeUntracked: boolean,
): Promise<void> {
  const untracked = includeUntracked ? ['--include-untracked'] : [];
  const text = message?.trim() ? ['-m', message.trim()] : [];
  await runGit(root, ['stash', 'push', ...untracked, ...text]);
}

export async function stashCommand(
  root: string,
  action: 'pop' | 'apply' | 'drop',
  index: number,
): Promise<void> {
  await runGit(root, ['stash', action, `stash@{${index}}`]);
}

/**
 * Renomeia `stash@{index}` sem mudar a ordem da lista: tira da pilha ele e os que estão
 * acima e guarda de volta, do mais antigo ao mais novo, com a mensagem nova no escolhido.
 * Os commits do stash não mudam; só a mensagem do reflog.
 */
export async function stashRename(root: string, index: number, message: string): Promise<void> {
  const stashes = parseStashes(await runGit(root, ['stash', 'list', `--format=${STASH_FORMAT}`]));
  const target = stashes.find((stash) => stash.index === index);
  if (!target) throw new Error(`stash@{${index}} não existe mais.`);
  const top = stashes.filter((stash) => stash.index <= index).sort((a, b) => a.index - b.index);
  for (const stash of top) {
    // Confere o topo antes de tirar: se a lista mudou no meio, para sem perder nada.
    const sha = (await runGit(root, ['rev-parse', 'stash@{0}'])).trim();
    if (sha !== stash.sha) throw new Error('A lista de stashes mudou durante a renomeação.');
    await runGit(root, ['stash', 'drop', 'stash@{0}']);
  }
  for (const stash of [...top].reverse()) {
    const text = stash.index === index ? stashMessage(stash.message, message) : stash.message;
    await runGit(root, ['stash', 'store', '-m', text, stash.sha]);
  }
}

/** Mantém o prefixo `On branch:` que o Git põe na mensagem do stash. */
export function stashMessage(current: string, message: string): string {
  const prefix = /^(?:WIP on|On) ([^:]+): /.exec(current);
  return prefix ? `On ${prefix[1]}: ${message}` : message;
}

/**
 * Commit de arquivos não rastreados de um stash criado com `--include-untracked`: é o
 * terceiro pai do commit do stash, com a mensagem `untracked files on …`.
 */
async function stashUntrackedCommit(
  root: string,
  parents: readonly string[],
): Promise<string | null> {
  if (parents.length !== 3) return null;
  const subject = await runGit(root, ['log', '-1', '--format=%s', parents[2]]);
  return subject.startsWith('untracked files on ') ? parents[2] : null;
}

export async function fetchAll(root: string, onStderr: (chunk: string) => void): Promise<void> {
  await runGit(root, ['fetch', '--all', '--prune', '--progress'], { onStderr });
}

/** Busca de todos os remotos sem perguntar nada; falha rápido se precisar de credenciais. */
export async function fetchInBackground(root: string): Promise<void> {
  await runGit(root, ['fetch', '--all', '--prune', '--quiet'], {
    interactive: false,
    timeoutMs: 90_000,
  });
}

export async function pull(root: string, onStderr: (chunk: string) => void): Promise<void> {
  await runGit(root, ['pull', '--no-edit', '--progress'], { onStderr });
}

/** Na primeira vez, cria o upstream no remoto padrão (N3). */
export async function push(root: string, onStderr: (chunk: string) => void): Promise<void> {
  const upstream = await runGit(
    root,
    ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'],
    {
      allowedExitCodes: [0, 128],
    },
  );
  if (upstream.trim()) {
    await runGit(root, ['push', '--progress'], { onStderr });
    return;
  }
  const remotes = (await runGit(root, ['remote'])).split('\n').filter(Boolean);
  if (remotes.length === 0)
    throw new GitError('Este repositório não tem nenhum remote configurado.', 1, ['push']);
  const remote = remotes.includes('origin') ? 'origin' : remotes[0];
  await runGit(root, ['push', '--progress', '-u', remote, 'HEAD'], { onStderr });
}
