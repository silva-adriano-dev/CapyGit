import type { BranchSyncStatus, RemoteCommit } from '../../../shared/types';
import { GitError, runGit } from './git-runner';

type Progress = (chunk: string) => void;

interface Upstream {
  readonly remote: string | null;
  /** `origin/feature`; montado como `<remote>/<branch>` quando a branch ainda não tem upstream. */
  readonly ref: string | null;
  readonly configured: boolean;
}

async function upstreamOf(root: string, branch: string): Promise<Upstream> {
  const line = await runGit(root, [
    'for-each-ref',
    '--format=%(upstream:short)%00%(upstream:remotename)',
    `refs/heads/${branch}`,
  ]);
  const [ref = '', remote = ''] = line.trim().split('\0');
  if (ref && remote) return { remote, ref, configured: true };
  const fallback = await defaultRemote(root);
  return { remote: fallback, ref: fallback ? `${fallback}/${branch}` : null, configured: false };
}

/** `origin` se existir; senão o primeiro remote. */
async function defaultRemote(root: string): Promise<string | null> {
  const remotes = (await runGit(root, ['remote'])).split('\n').filter(Boolean);
  return remotes.includes('origin') ? 'origin' : (remotes[0] ?? null);
}

async function verify(root: string, ref: string): Promise<string | null> {
  const sha = await runGit(root, ['rev-parse', '-q', '--verify', `${ref}^{commit}`], {
    allowedExitCodes: [0, 1],
  });
  return sha.trim() || null;
}

/** Simula o merge sem tocar no working tree. `null` quando o Git é antigo demais para isso. */
async function predictMerge(
  root: string,
  ours: string,
  theirs: string,
): Promise<{ tree: string | null; conflictedFiles: string[] } | null> {
  try {
    const output = await runGit(
      root,
      ['merge-tree', '--write-tree', '--name-only', '--no-messages', ours, theirs],
      { allowedExitCodes: [0, 1] },
    );
    const [tree = '', ...rest] = output.split('\n');
    const conflictedFiles = rest.map((line) => line.trim()).filter(Boolean);
    return { tree: conflictedFiles.length ? null : tree.trim(), conflictedFiles };
  } catch {
    return null;
  }
}

async function currentBranch(root: string): Promise<string | null> {
  const name = await runGit(root, ['symbolic-ref', '--short', '-q', 'HEAD'], {
    allowedExitCodes: [0, 1],
  });
  return name.trim() || null;
}

const MAX_REMOTE_COMMITS = 20;

async function commitsOnlyIn(root: string, tip: string, exclude: string): Promise<RemoteCommit[]> {
  const output = await runGit(root, [
    'log',
    `-n${MAX_REMOTE_COMMITS}`,
    '--format=%h%x1f%s%x1f%an',
    `${exclude}..${tip}`,
  ]);
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha = '', subject = '', author = ''] = line.split('\x1f');
      return { sha, subject, author };
    });
}

/** Situação da branch em relação ao remoto. Com `fetch`, busca o remoto antes. */
export async function branchStatus(
  root: string,
  branch: string,
  onStderr?: Progress,
): Promise<BranchSyncStatus> {
  const upstream = await upstreamOf(root, branch);
  if (upstream.remote && onStderr)
    await runGit(root, ['fetch', '--prune', '--progress', upstream.remote], { onStderr });

  const branchSha = await verify(root, `refs/heads/${branch}`);
  if (!branchSha) throw new GitError(`A branch ${branch} não existe.`, 1, ['rev-parse']);
  const upstreamSha = upstream.ref ? await verify(root, `refs/remotes/${upstream.ref}`) : null;
  const base = {
    branch,
    isCurrent: (await currentBranch(root)) === branch,
    remote: upstream.remote,
    upstream: upstreamSha ? upstream.ref : null,
    upstreamConfigured: upstream.configured,
    upstreamSha,
  };
  if (!upstreamSha) {
    const ahead = Number(await runGit(root, ['rev-list', '--count', branchSha]));
    return { ...base, ahead, behind: 0, conflicts: false, conflictedFiles: [], remoteCommits: [] };
  }

  const counts = await runGit(root, [
    'rev-list',
    '--left-right',
    '--count',
    `${branchSha}...${upstreamSha}`,
  ]);
  const [ahead, behind] = counts.trim().split(/\s+/).map(Number);
  const remoteCommits = behind ? await commitsOnlyIn(root, upstreamSha, branchSha) : [];
  if (!ahead || !behind)
    return { ...base, ahead, behind, conflicts: false, conflictedFiles: [], remoteCommits };

  const prediction = await predictMerge(root, branchSha, upstreamSha);
  return {
    ...base,
    ahead,
    behind,
    conflicts: prediction ? prediction.conflictedFiles.length > 0 : null,
    conflictedFiles: prediction?.conflictedFiles ?? [],
    remoteCommits,
  };
}

/**
 * Traz os commits do remoto para a branch, sem nunca parar no meio com conflito:
 * avança (fast-forward) ou faz o merge só quando ele não tem conflito.
 * Funciona também numa branch que não está em uso, sem checkout.
 */
export async function pullBranch(root: string, branch: string): Promise<void> {
  const status = await branchStatus(root, branch);
  if (!status.upstream || !status.upstreamSha)
    throw new GitError(`A branch ${branch} não existe no remoto.`, 1, ['pull']);
  if (!status.behind) return;
  if (status.conflicts !== false)
    throw new GitError(`O pull de ${branch} daria conflito.`, 1, ['pull']);

  const branchRef = `refs/heads/${branch}`;
  const branchSha = (await verify(root, branchRef))!;
  if (status.isCurrent) {
    const args = status.ahead ? ['merge', '--no-edit'] : ['merge', '--ff-only'];
    await runGit(root, ['-c', 'core.editor=true', ...args, status.upstream]);
    return;
  }
  if (!status.ahead) {
    await runGit(root, ['update-ref', branchRef, status.upstreamSha, branchSha]);
    return;
  }
  const prediction = await predictMerge(root, branchSha, status.upstreamSha);
  if (!prediction?.tree) throw new GitError(`O pull de ${branch} daria conflito.`, 1, ['pull']);
  const commit = await runGit(root, [
    'commit-tree',
    prediction.tree,
    '-p',
    branchSha,
    '-p',
    status.upstreamSha,
    '-m',
    `Merge branch '${status.upstream}' into ${branch}`,
  ]);
  await runGit(root, ['update-ref', branchRef, commit.trim(), branchSha]);
}

/** Envia a branch; na primeira vez cria o upstream. `force` usa --force-with-lease. */
export async function pushBranch(
  root: string,
  branch: string,
  force: boolean,
  onStderr: Progress,
): Promise<void> {
  const upstream = await upstreamOf(root, branch);
  if (!upstream.remote)
    throw new GitError('Este repositório não tem nenhum remote configurado.', 1, ['push']);
  const target = upstream.configured ? upstream.ref!.slice(upstream.remote.length + 1) : branch;
  await runGit(
    root,
    [
      'push',
      '--progress',
      ...(force ? ['--force-with-lease'] : []),
      ...(upstream.configured ? [] : ['-u']),
      upstream.remote,
      `refs/heads/${branch}:refs/heads/${target}`,
    ],
    { onStderr },
  );
}

/** Envia uma tag para o remote padrão. Nunca sobrescreve uma tag que já exista lá. */
export async function pushTag(root: string, name: string, onStderr: Progress): Promise<void> {
  const remote = await defaultRemote(root);
  if (!remote)
    throw new GitError('Este repositório não tem nenhum remote configurado.', 1, ['push']);
  await runGit(root, ['push', '--progress', remote, `refs/tags/${name}:refs/tags/${name}`], {
    onStderr,
  });
}

/**
 * Renomeia a branch local. Com `alsoRemote`, publica o nome novo (com upstream) e apaga o
 * antigo no remoto, mas só se ele ainda estiver onde o último fetch o viu.
 */
export async function renameBranch(
  root: string,
  from: string,
  to: string,
  alsoRemote: boolean,
  onStderr: Progress,
): Promise<void> {
  await runGit(root, ['check-ref-format', '--branch', to]);
  const upstream = alsoRemote ? await upstreamOf(root, from) : null;
  if (upstream && !upstream.configured)
    throw new GitError(`A branch ${from} não está publicada no remoto.`, 1, ['branch']);
  const oldRemoteSha = upstream?.ref ? await verify(root, `refs/remotes/${upstream.ref}`) : null;

  await runGit(root, ['branch', '-m', from, to]);
  if (!upstream?.remote || !upstream.ref) return;

  const remote = upstream.remote;
  const remoteBranch = upstream.ref.slice(remote.length + 1);
  const publishNew = () =>
    runGit(root, ['push', '--progress', '-u', remote, `refs/heads/${to}:refs/heads/${to}`], {
      onStderr,
    });
  /** Só apaga se a branch antiga ainda estiver onde o último fetch a viu. */
  const deleteOld = (sha: string) =>
    runGit(
      root,
      [
        'push',
        '--progress',
        `--force-with-lease=refs/heads/${remoteBranch}:${sha}`,
        remote,
        `:refs/heads/${remoteBranch}`,
      ],
      { onStderr },
    );
  const changedRemotely = (detail: string) =>
    new GitError(
      `${detail}: ${upstream.ref} recebeu commits que você ainda não baixou. ` +
        'Faça fetch e confira antes de apagá-la.',
      1,
      ['push'],
    );

  // "feature" e "feature/nova" não podem existir juntas no remoto: apaga a antiga primeiro.
  const nested = to.startsWith(`${remoteBranch}/`) || remoteBranch.startsWith(`${to}/`);
  if (nested && oldRemoteSha) {
    try {
      await deleteOld(oldRemoteSha);
    } catch {
      throw changedRemotely(`A branch virou ${to} só localmente`);
    }
    await publishNew();
    return;
  }

  await publishNew();
  if (!oldRemoteSha) return;
  try {
    await deleteOld(oldRemoteSha);
  } catch {
    throw changedRemotely(`A branch virou ${to} e foi publicada, mas a antiga não foi apagada`);
  }
}
