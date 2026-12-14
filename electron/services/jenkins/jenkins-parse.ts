import type {
  JenkinsResult,
  JenkinsRun,
  JenkinsStage,
  JenkinsStageDetail,
} from '../../../shared/types';

/** Campos pedidos ao Jenkins para cada build: o necessário para a lista e para achar a branch. */
const GIT_ACTIONS = 'actions[remoteUrls,lastBuiltRevision[branch[name]]]';
const BUILD_FIELDS = `number,result,building,timestamp,duration,estimatedDuration,${GIT_ACTIONS}`;
const JOB_FIELDS =
  `name,_class,lastBuild[${BUILD_FIELDS}],lastCompletedBuild[${GIT_ACTIONS}],` +
  `lastSuccessfulBuild[${GIT_ACTIONS}]`;

/** Árvore de jobs em uma única chamada, entrando em até quatro níveis de pastas. */
export const JOBS_TREE = `jobs[${JOB_FIELDS},jobs[${JOB_FIELDS},jobs[${JOB_FIELDS},jobs[${JOB_FIELDS}]]]]`;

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
  readonly lastSuccessfulBuild?: RawBuild | null;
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

/** `gitlab.empresa/grupo/projeto` → `grupo/projeto`. */
function repoPath(normalized: string): string {
  return normalized.slice(normalized.indexOf('/') + 1);
}

/** Remotos do repositório prontos para comparar com as URLs que o Jenkins registrou. */
export interface RepoMatcher {
  readonly urls: ReadonlySet<string>;
  /** `grupo/projeto`, para quando o Jenkins usa outro endereço do mesmo servidor (IP, alias). */
  readonly paths: ReadonlySet<string>;
}

export function repoMatcher(remoteUrls: readonly string[]): RepoMatcher {
  const urls = new Set(remoteUrls.map(normalizeGitUrl));
  // Só caminhos com grupo e projeto: `projeto` sozinho poderia coincidir com outro repositório.
  const paths = new Set([...urls].map(repoPath).filter((path) => path.includes('/')));
  return { urls, paths };
}

export function sameRepository(url: string, matcher: RepoMatcher): boolean {
  const normalized = normalizeGitUrl(url);
  return matcher.urls.has(normalized) || matcher.paths.has(repoPath(normalized));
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
  matcher: RepoMatcher,
  remotes: readonly string[],
): { matches: boolean; branch: string | null } {
  let matches = false;
  for (const action of build?.actions ?? []) {
    const urls = Array.isArray(action?.remoteUrls) ? action.remoteUrls : [];
    if (!urls.some((url) => typeof url === 'string' && sameRepository(url, matcher))) {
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
  const matcher = repoMatcher(repoRemoteUrls);
  const matched: MatchedJob[] = [];
  for (const job of jobs ?? []) {
    if (typeof job.name !== 'string') continue;
    const path = [...parent, job.name];
    if (job.jobs?.length) {
      matched.push(...matchJobs(job.jobs, repoRemoteUrls, remoteNames, path));
      continue;
    }
    // O build em andamento (ou um que falhou antes do checkout) pode não ter os dados do Git:
    // vale o último completo e, por fim, o último com sucesso.
    const found = [job.lastBuild, job.lastCompletedBuild, job.lastSuccessfulBuild].map((build) =>
      gitBranch(build, matcher, remoteNames),
    );
    if (!found.some((item) => item.matches)) continue;
    const branch = found.find((item) => item.branch)?.branch ?? null;
    matched.push({ path, branch, lastBuild: summarize(job) });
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

interface RawStage {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly status?: unknown;
  readonly startTimeMillis?: unknown;
  readonly durationMillis?: unknown;
}

/** Etapas de `wfapi/describe` (ou de um item de `wfapi/runs`), na ordem do pipeline. */
export function stageDetails(
  describe: { stages?: readonly RawStage[] } | null,
): JenkinsStageDetail[] {
  return (describe?.stages ?? [])
    .filter((stage) => typeof stage.name === 'string' && typeof stage.status === 'string')
    .map((stage) => ({
      id: String(stage.id ?? stage.name),
      name: stage.name as string,
      status: stage.status as string,
      startTime: number(stage.startTimeMillis),
      duration: number(stage.durationMillis),
    }));
}

interface RawRun extends RawStage {
  readonly stages?: readonly RawStage[];
}

/** Últimos builds de `wfapi/runs`, com as etapas de cada um. */
export function parseRuns(runs: unknown, jobUrl: string, limit: number): JenkinsRun[] {
  if (!Array.isArray(runs)) return [];
  return (runs as RawRun[])
    .filter((run) => /^\d+$/.test(String(run.id)))
    .slice(0, limit)
    .map((run) => ({
      number: Number(run.id),
      url: `${jobUrl}${String(run.id)}/`,
      status: typeof run.status === 'string' ? run.status : 'NOT_EXECUTED',
      startTime: number(run.startTimeMillis),
      duration: number(run.durationMillis),
      stages: stageDetails(run),
    }));
}

/** Tira as cores ANSI e as anotações escondidas que alguns plugins põem no console. */
const ESC = String.fromCharCode(27);
const HIDDEN_NOTE = new RegExp(`${ESC}\\[8mha:[^${ESC}]*${ESC}\\[0m`, 'g');
const ANSI = new RegExp(`${ESC}\\[[0-9;]*[A-Za-z]`, 'g');

export function cleanConsole(text: string): string {
  return text.replace(HIDDEN_NOTE, '').replace(ANSI, '');
}

/** `a, b; c` → `['a', 'b', 'c']`: vírgula, ponto e vírgula ou quebra de linha separam. */
export function splitJobs(input: string): string[] {
  return input
    .split(/[,;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}
