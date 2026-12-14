import type { JenkinsResult, JenkinsStage } from '../../../shared/types';

/** Campos pedidos ao Jenkins para cada build: o necessário para a lista e para achar a branch. */
const GIT_ACTIONS = 'actions[remoteUrls,lastBuiltRevision[branch[name]]]';
const BUILD_FIELDS = `number,result,building,timestamp,duration,estimatedDuration,${GIT_ACTIONS}`;
const JOB_FIELDS = `name,_class,lastBuild[${BUILD_FIELDS}],lastCompletedBuild[${GIT_ACTIONS}]`;

/** Árvore de jobs em uma única chamada, entrando em até três níveis de pastas. */
export const JOBS_TREE = `jobs[${JOB_FIELDS},jobs[${JOB_FIELDS},jobs[${JOB_FIELDS}]]]`;

interface RawAction {
  readonly remoteUrls?: unknown;
  readonly lastBuiltRevision?: { readonly branch?: readonly { readonly name?: unknown }[] };
}

interface RawBuild {
  readonly number?: unknown;
  readonly result?: unknown;
  readonly building?: unknown;
  readonly timestamp?: unknown;
  readonly duration?: unknown;
  readonly estimatedDuration?: unknown;
  readonly actions?: readonly (RawAction | null)[];
}

export interface RawJob {
  readonly name?: unknown;
  readonly _class?: unknown;
  readonly lastBuild?: RawBuild | null;
  readonly lastCompletedBuild?: RawBuild | null;
  readonly jobs?: readonly RawJob[];
}

/** Job que usa o repositório, antes de buscar a etapa do pipeline. */
export interface MatchedJob {
  /** Segmentos do caminho, das pastas até o job. */
  readonly path: readonly string[];
  readonly branch: string | null;
  readonly lastBuild: {
    readonly number: number;
    readonly result: JenkinsResult | null;
    readonly building: boolean;
    readonly timestamp: number;
    readonly duration: number;
    readonly estimatedDuration: number;
  } | null;
}

const RESULTS: readonly JenkinsResult[] = [
  'SUCCESS',
  'FAILURE',
  'UNSTABLE',
  'ABORTED',
  'NOT_BUILT',
];

/**
 * Reduz uma URL do Git a `host/caminho`, para comparar o remoto do repositório com o do Jenkins
 * mesmo quando um usa HTTPS e o outro SSH, com ou sem `.git` e usuário.
 */
export function normalizeGitUrl(url: string): string {
  let value = url.trim().toLowerCase();
  const scp = /^[\w.-]+@([\w.-]+):(?!\/)(.+)$/.exec(value);
  if (scp) value = `${scp[1]}/${scp[2]}`;
  else value = value.replace(/^[a-z+]+:\/\//, '').replace(/^[^@/]+@/, '');
  return value
    .replace(/:\d+\//, '/')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');
}

/** `refs/remotes/origin/develop`, `origin/develop` ou `refs/heads/develop` → `develop`. */
export function branchName(raw: string, remotes: readonly string[]): string {
  let name = raw.replace(/^refs\/remotes\//, '').replace(/^refs\/heads\//, '');
  for (const remote of new Set([...remotes, 'origin'])) {
    if (name.startsWith(`${remote}/`)) {
      name = name.slice(remote.length + 1);
      break;
    }
  }
  return name;
}

/**
 * Branch que o build compilou a partir do repositório. Um pipeline pode ter várias ações do
 * Git (bibliotecas compartilhadas, outros checkouts): vale só a do remoto deste repositório.
 */
function gitBranch(
  build: RawBuild | null | undefined,
  repoUrls: ReadonlySet<string>,
  remotes: readonly string[],
): { matches: boolean; branch: string | null } {
  let matches = false;
  for (const action of build?.actions ?? []) {
    const urls = Array.isArray(action?.remoteUrls) ? action.remoteUrls : [];
    if (!urls.some((url) => typeof url === 'string' && repoUrls.has(normalizeGitUrl(url)))) {
      continue;
    }
    matches = true;
    const raw = action?.lastBuiltRevision?.branch?.[0]?.name;
    if (typeof raw === 'string' && raw) return { matches, branch: branchName(raw, remotes) };
  }
  return { matches, branch: null };
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Percorre a árvore de jobs (com pastas) e devolve os que usam algum remoto do repositório. */
export function matchJobs(
  jobs: readonly RawJob[] | undefined,
  repoRemoteUrls: readonly string[],
  remoteNames: readonly string[],
  parent: readonly string[] = [],
): MatchedJob[] {
  const repoUrls = new Set(repoRemoteUrls.map(normalizeGitUrl));
  const matched: MatchedJob[] = [];
  for (const job of jobs ?? []) {
    if (typeof job.name !== 'string') continue;
    const path = [...parent, job.name];
    if (job.jobs?.length) {
      matched.push(...matchJobs(job.jobs, repoRemoteUrls, remoteNames, path));
      continue;
    }
    // O build em andamento pode ainda não ter feito o checkout: vale o último completo.
    const last = gitBranch(job.lastBuild, repoUrls, remoteNames);
    const completed = gitBranch(job.lastCompletedBuild, repoUrls, remoteNames);
    if (!last.matches && !completed.matches) continue;
    matched.push({ path, branch: last.branch ?? completed.branch, lastBuild: summarize(job) });
  }
  return matched;
}

/** Último build do job, só com o que a lista mostra. */
export function summarize(job: RawJob): MatchedJob['lastBuild'] {
  const build = job.lastBuild;
  if (!build || typeof build.number !== 'number') return null;
  return {
    number: build.number,
    result: RESULTS.includes(build.result as JenkinsResult)
      ? (build.result as JenkinsResult)
      : null,
    building: build.building === true,
    timestamp: number(build.timestamp),
    duration: number(build.duration),
    estimatedDuration: number(build.estimatedDuration),
  };
}

/** Acha o job pelo caminho (`pasta/job`) na árvore já carregada. */
export function findJob(
  jobs: readonly RawJob[] | undefined,
  path: readonly string[],
): RawJob | null {
  const [head, ...rest] = path;
  const job = (jobs ?? []).find((item) => item.name === head);
  if (!job) return null;
  return rest.length ? findJob(job.jobs, rest) : job;
}

/**
 * Converte o que o usuário digitou em caminho de job: aceita `pasta/job` ou o link copiado do
 * Jenkins (`https://jenkins/job/pasta/job/nome/`).
 */
export function jobPathFromInput(value: string): string[] {
  const text = value.trim();
  if (/^https?:\/\//i.test(text)) {
    const segments = new URL(text).pathname.split('/').filter(Boolean);
    const path: string[] = [];
    for (let index = 0; index < segments.length - 1; index++) {
      if (segments[index] === 'job') path.push(decodeURIComponent(segments[++index]));
    }
    return path;
  }
  return text
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean);
}

interface RawDescribe {
  readonly stages?: readonly { readonly name?: unknown; readonly status?: unknown }[];
}

const RUNNING = ['IN_PROGRESS', 'PAUSED_PENDING_INPUT'];
const BROKEN = ['FAILED', 'UNSTABLE', 'ABORTED'];

/** Etapa que interessa no Stage View: a que está rodando ou, se terminou mal, a que quebrou. */
export function interestingStage(describe: RawDescribe | null): JenkinsStage | null {
  const stages = (describe?.stages ?? []).filter(
    (stage): stage is { name: string; status: string } =>
      typeof stage.name === 'string' && typeof stage.status === 'string',
  );
  const pick =
    stages.find((stage) => RUNNING.includes(stage.status)) ??
    stages.find((stage) => BROKEN.includes(stage.status));
  return pick ? { name: pick.name, status: pick.status } : null;
}
