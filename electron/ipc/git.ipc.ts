import {
  branchStatus,
  pullBranch,
  pushBranch,
  pushTag,
  renameBranch,
} from '../services/git/branch-sync';
import * as git from '../services/git/git-service';
import type { RepoQueue } from '../services/git/repo-queue';
import type { RepoRegistry } from '../services/repo/repo-registry';
import { writeWorkingFile } from '../services/repo/working-files';
import * as validate from '../utils/validate';
import { emit, progressReporter } from './emit';
import { handle } from './handle';

interface GitIpcDependencies {
  readonly registry: RepoRegistry;
  readonly queue: RepoQueue;
}

const MAX_LOG_PAGE = 2_000;

export function registerGitIpc({ registry, queue }: GitIpcDependencies): void {
  /** Operações de escrita: entram na fila do repositório e avisam a interface ao terminar. */
  const write = async <T>(repoId: unknown, operation: (root: string) => Promise<T>): Promise<T> => {
    const root = registry.require(repoId);
    try {
      return await queue.run(root, () => operation(root));
    } finally {
      emit('repo:changed', { repoId: root });
    }
  };

  const withProgress =
    (label: string, run: (root: string, onStderr: (chunk: string) => void) => Promise<void>) =>
    async (root: string) => {
      const progress = progressReporter(label);
      try {
        await run(root, progress.onStderr);
      } finally {
        progress.done();
      }
    };

  handle('git:log', async (r) => {
    const limit = Math.min(validate.index(r?.limit), MAX_LOG_PAGE);
    return git.readLog(registry.require(r?.repoId), validate.index(r?.skip), limit);
  });
  handle('git:status', async (r) => git.readStatus(registry.require(r?.repoId)));
  handle('git:refs', async (r) => git.readRefs(registry.require(r?.repoId)));
  handle('git:commitDetail', async (r) =>
    git.readCommitDetail(registry.require(r?.repoId), validate.sha(r?.sha)),
  );
  handle('git:lastCommitMessage', async (r) =>
    git.readLastCommitMessage(registry.require(r?.repoId)),
  );
  handle('git:diff', async (r) => {
    const root = registry.require(r?.repoId);
    const path = validate.relativePath(r?.path);
    const oldPath = r?.oldPath === undefined ? undefined : validate.relativePath(r.oldPath);
    const target = r?.target;
    if (target?.kind === 'commit')
      return git.readDiff(root, { kind: 'commit', sha: validate.sha(target.sha) }, path, oldPath);
    if (target?.kind === 'working') {
      return git.readDiff(
        root,
        { kind: 'working', staged: target.staged === true, untracked: target.untracked === true },
        path,
        oldPath,
      );
    }
    throw new validate.ValidationError('Alvo de diff inválido');
  });

  handle('git:fileContent', async (r) => {
    const root = registry.require(r?.repoId);
    const path = validate.relativePath(r?.path);
    const target = r?.target;
    if (target?.kind === 'commit')
      return git.readFileAt(root, { kind: 'commit', sha: validate.sha(target.sha) }, path);
    if (target?.kind === 'working')
      return git.readFileAt(
        root,
        { kind: 'working', staged: target.staged === true, untracked: target.untracked === true },
        path,
      );
    throw new validate.ValidationError('Origem do arquivo inválida');
  });

  handle('repo:writeFile', async (r) => {
    const path = validate.relativePath(r?.path);
    const content = validate.fileContent(r?.content);
    await write(r?.repoId, (root) => writeWorkingFile(root, path, content));
  });

  handle('git:stage', (r) =>
    write(r?.repoId, (root) => git.stage(root, validate.relativePaths(r?.paths))),
  );
  handle('git:unstage', (r) =>
    write(r?.repoId, (root) => git.unstage(root, validate.relativePaths(r?.paths))),
  );
  handle('git:discard', (r) =>
    write(r?.repoId, (root) =>
      git.discard(
        root,
        validate.optionalRelativePaths(r?.tracked),
        validate.optionalRelativePaths(r?.untracked),
      ),
    ),
  );
  handle('git:commit', (r) =>
    write(r?.repoId, (root) =>
      git.commit(
        root,
        {
          summary: validate.text(r?.summary, 'Resumo'),
          description: validate.text(r?.description ?? '', 'Descrição', { allowEmpty: true }),
        },
        r?.amend === true,
      ),
    ),
  );
  handle('git:checkout', (r) =>
    write(r?.repoId, (root) => {
      const kind = validate.oneOf(r?.kind, ['local', 'remote', 'commit'] as const, 'tipo');
      const ref = kind === 'commit' ? validate.sha(r?.ref) : validate.refName(r?.ref);
      return git.checkout(root, ref, kind);
    }),
  );
  handle('git:branchCreate', (r) =>
    write(r?.repoId, (root) =>
      git.createBranch(
        root,
        validate.refName(r?.name, 'nome da branch'),
        r?.startPoint === undefined ? undefined : validate.sha(r.startPoint),
        r?.checkout === true,
      ),
    ),
  );
  handle('git:branchDelete', (r) =>
    write(r?.repoId, (root) =>
      git.deleteBranch(root, validate.refName(r?.name), r?.force === true),
    ),
  );
  handle('git:branchRename', (r) =>
    write(r?.repoId, (root) => {
      const from = validate.refName(r?.from, 'branch');
      const to = validate.refName(r?.to, 'nome novo');
      const progress = progressReporter(`Renomeando ${from}`);
      return renameBranch(root, from, to, r?.alsoRemote === true, progress.onStderr).finally(
        progress.done,
      );
    }),
  );
  handle('git:tagCreate', (r) =>
    write(r?.repoId, (root) =>
      git.createTag(
        root,
        validate.refName(r?.name, 'nome da tag'),
        validate.sha(r?.sha),
        r?.message === undefined
          ? undefined
          : validate.text(r.message, 'mensagem da tag', { allowEmpty: true }),
      ),
    ),
  );
  handle('git:tagPush', (r) =>
    write(r?.repoId, (root) => {
      const name = validate.refName(r?.name, 'nome da tag');
      const progress = progressReporter(`Push da tag ${name}`);
      return pushTag(root, name, progress.onStderr).finally(progress.done);
    }),
  );
  handle('git:tagDelete', (r) =>
    write(r?.repoId, (root) => git.deleteTag(root, validate.refName(r?.name))),
  );
  handle('git:cherryPick', (r) =>
    write(r?.repoId, (root) => git.cherryPick(root, validate.sha(r?.sha))),
  );
  handle('git:revert', (r) => write(r?.repoId, (root) => git.revert(root, validate.sha(r?.sha))));
  handle('git:merge', (r) => write(r?.repoId, (root) => git.merge(root, validate.refName(r?.ref))));
  handle('git:rebase', (r) =>
    write(r?.repoId, (root) =>
      git.rebase(
        root,
        validate.refName(r?.onto, 'onto'),
        r?.branch === undefined ? undefined : validate.refName(r.branch, 'branch'),
      ),
    ),
  );
  handle('git:branchMove', (r) =>
    write(r?.repoId, (root) =>
      git.moveBranch(
        root,
        validate.refName(r?.name, 'branch'),
        validate.refName(r?.target, 'destino'),
      ),
    ),
  );
  handle('git:conflictInfo', async (r) =>
    git.conflictInfo(registry.require(r?.repoId), validate.relativePath(r?.path)),
  );
  handle('git:resolveSide', (r) =>
    write(r?.repoId, (root) =>
      git.resolveWithSide(
        root,
        validate.relativePath(r?.path),
        validate.oneOf(r?.side, ['ours', 'theirs'] as const, 'lado'),
      ),
    ),
  );
  handle('git:branchCheck', (r) =>
    write(r?.repoId, (root) => {
      const branch = validate.refName(r?.branch, 'branch');
      const progress = progressReporter(`Verificando ${branch}`);
      return branchStatus(root, branch, progress.onStderr).finally(progress.done);
    }),
  );
  handle('git:branchPull', (r) =>
    write(r?.repoId, (root) => pullBranch(root, validate.refName(r?.branch, 'branch'))),
  );
  handle('git:branchPush', (r) =>
    write(r?.repoId, (root) => {
      const branch = validate.refName(r?.branch, 'branch');
      const progress = progressReporter(`Push de ${branch}`);
      return pushBranch(root, branch, r?.force === true, progress.onStderr).finally(progress.done);
    }),
  );
  handle('git:operationContinue', (r) => write(r?.repoId, (root) => git.continueOperation(root)));
  handle('git:operationAbort', (r) => write(r?.repoId, (root) => git.abortOperation(root)));
  handle('git:reset', (r) =>
    write(r?.repoId, (root) =>
      git.reset(
        root,
        validate.sha(r?.sha),
        validate.oneOf(r?.mode, ['soft', 'mixed', 'hard'] as const, 'modo'),
      ),
    ),
  );
  handle('git:stashPush', (r) =>
    write(r?.repoId, (root) =>
      git.stashPush(
        root,
        r?.message === undefined
          ? undefined
          : validate.text(r.message, 'mensagem', { allowEmpty: true }),
        r?.includeUntracked === true,
      ),
    ),
  );
  handle('git:stashPop', (r) =>
    write(r?.repoId, (root) => git.stashCommand(root, 'pop', validate.index(r?.index))),
  );
  handle('git:stashApply', (r) =>
    write(r?.repoId, (root) => git.stashCommand(root, 'apply', validate.index(r?.index))),
  );
  handle('git:stashDrop', (r) =>
    write(r?.repoId, (root) => git.stashCommand(root, 'drop', validate.index(r?.index))),
  );
  handle('git:stashRename', (r) =>
    write(r?.repoId, (root) =>
      git.stashRename(root, validate.index(r?.index), validate.text(r?.message, 'mensagem')),
    ),
  );
  handle('git:fetchBackground', (r) => write(r?.repoId, git.fetchInBackground));
  handle('git:fetch', (r) => write(r?.repoId, withProgress('Fetch', git.fetchAll)));
  handle('git:pull', (r) => write(r?.repoId, withProgress('Pull', git.pull)));
  handle('git:push', (r) => write(r?.repoId, withProgress('Push', git.push)));
}
