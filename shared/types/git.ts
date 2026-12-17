export type RepoState = 'clean' | 'merging' | 'rebasing' | 'cherry-picking' | 'reverting';

export interface RepoInfo {
  /** Caminho absoluto da raiz do working tree; serve também de identificador. */
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly currentBranch: string | null;
  readonly isDetached: boolean;
  /** `null` num repositório ainda sem commits. */
  readonly headSha: string | null;
  readonly state: RepoState;
}

export type RefType = 'local' | 'remote' | 'tag' | 'head';

export interface RefLabel {
  readonly name: string;
  readonly type: RefType;
  readonly remote?: string;
  /** Branch local para a qual o HEAD aponta. */
  readonly isHead?: boolean;
}

export interface Commit {
  readonly sha: string;
  readonly parents: readonly string[];
  readonly authorName: string;
  readonly authorEmail: string;
  /** Segundos desde a época Unix. */
  readonly authorDate: number;
  readonly subject: string;
  readonly refs: readonly RefLabel[];
}

export type FileStatus =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'typechange'
  | 'conflicted'
  | 'untracked';

export interface FileChange {
  readonly path: string;
  readonly oldPath?: string;
  readonly status: FileStatus;
}

export interface CommitDetail extends Commit {
  readonly committerName: string;
  readonly committerEmail: string;
  readonly commitDate: number;
  readonly body: string;
  readonly files: readonly FileChange[];
}

export interface StatusResult {
  readonly branch: string | null;
  readonly upstream?: string;
  readonly ahead: number;
  readonly behind: number;
  readonly staged: readonly FileChange[];
  readonly unstaged: readonly FileChange[];
  readonly conflicted: readonly FileChange[];
}

export interface Branch {
  readonly name: string;
  readonly isRemote: boolean;
  readonly remote?: string;
  readonly isCurrent: boolean;
  readonly sha: string;
  readonly upstream?: string;
  readonly ahead: number;
  readonly behind: number;
  /** O upstream configurado não existe mais no remoto. */
  readonly upstreamGone: boolean;
}

export interface Tag {
  readonly name: string;
  readonly sha: string;
}

export interface Remote {
  readonly name: string;
  readonly fetchUrl: string;
  readonly pushUrl: string;
}

export interface Stash {
  readonly index: number;
  readonly sha: string;
  readonly message: string;
}

export interface RepoRefs {
  readonly branches: readonly Branch[];
  readonly tags: readonly Tag[];
  readonly remotes: readonly Remote[];
  readonly stashes: readonly Stash[];
}

export type DiffTarget =
  | { readonly kind: 'commit'; readonly sha: string }
  | { readonly kind: 'working'; readonly staged: boolean; readonly untracked: boolean };

/** Conteúdo de um arquivo numa versão: commit, index ou working tree. */
export type FileContent =
  | { readonly kind: 'text'; readonly content: string }
  | { readonly kind: 'binary' }
  | { readonly kind: 'tooLarge'; readonly size: number }
  /** O arquivo não existe nessa versão (foi apagado ou ainda não tinha sido criado). */
  | { readonly kind: 'missing' };

export interface RecentRepo {
  readonly path: string;
  readonly name: string;
  readonly openedAt: number;
}

export type OpenRepoResult =
  | { readonly kind: 'opened'; readonly repo: RepoInfo }
  | { readonly kind: 'not-repository'; readonly path: string }
  | { readonly kind: 'cancelled' };

/** Pasta com vários repositórios: quantos achou e quantos eram novos na lista. */
export type AddFolderResult =
  | { readonly kind: 'cancelled' }
  | {
      readonly kind: 'added';
      readonly found: number;
      readonly added: number;
      readonly recent: readonly RecentRepo[];
    };

export type ResetMode = 'soft' | 'mixed' | 'hard';
export type CheckoutKind = 'local' | 'remote' | 'commit';

export interface CommandLogEntry {
  readonly id: number;
  readonly cwd: string;
  readonly args: readonly string[];
  readonly startedAt: number;
  readonly durationMs: number;
  readonly exitCode: number;
  readonly error?: string;
}

export interface OperationProgress {
  readonly label: string;
  /** `null` quando o Git ainda não informou porcentagem. */
  readonly percent: number | null;
  readonly done: boolean;
}

export interface CommitMessage {
  readonly summary: string;
  readonly description: string;
}

/** Situação de um arquivo em conflito, para o resolvedor. */
export interface ConflictInfo {
  /** O arquivo existe na versão atual (HEAD) / na que está chegando. Falso = foi apagado nela. */
  readonly oursExists: boolean;
  readonly theirsExists: boolean;
  /** Nome legível do que está chegando (branch ou commit), quando dá para descobrir. */
  readonly theirsName: string | null;
}

export type ConflictSide = 'ours' | 'theirs';

/** Situação de uma branch local em relação ao remoto, antes de um pull ou push. */
export interface BranchSyncStatus {
  readonly branch: string;
  readonly isCurrent: boolean;
  /** Remote usado (o do upstream, ou o padrão quando ainda não há upstream). */
  readonly remote: string | null;
  /** `origin/x` quando a branch existe no remoto; `null` quando ainda não existe. */
  readonly upstream: string | null;
  readonly upstreamConfigured: boolean;
  readonly upstreamSha: string | null;
  /** Commits só na branch local / só no remoto. */
  readonly ahead: number;
  readonly behind: number;
  /** Se juntar as duas daria conflito; `null` quando não dá para prever (Git antigo). */
  readonly conflicts: boolean | null;
  readonly conflictedFiles: readonly string[];
  /** Commits que só existem no remoto (até 20, mais novos primeiro): o que um push forçado apagaria. */
  readonly remoteCommits: readonly RemoteCommit[];
}

export interface RemoteCommit {
  readonly sha: string;
  readonly subject: string;
  readonly author: string;
}
