import type {
  JenkinsConfigInput,
  JenkinsJob,
  JenkinsStage,
  JenkinsStatus,
  JenkinsTestResult,
  SavedJenkinsJob,
} from '../../../shared/types';
import type { JenkinsConfigStore, JenkinsCredentials } from './jenkins-config';
import {
  findJob,
  interestingStage,
  jobPathFromInput,
  JOBS_TREE,
  matchJobs,
  summarize,
  type MatchedJob,
  type RawJob,
} from './jenkins-parse';

/** `fetch` do Electron (`net.fetch`, que usa os certificados e o proxy do sistema) ou do Node. */
export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 10_000;
const MAX_CACHED_STAGES = 300;

/** Falha ao falar com o Jenkins, já com a mensagem para mostrar. */
export class JenkinsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JenkinsError';
  }
}

/** `https://jenkins/` + `['loja', 'api']` → `https://jenkins/job/loja/job/api/`. */
export function jobUrl(base: string, path: readonly string[]): string {
  return base + path.map((segment) => `job/${encodeURIComponent(segment)}/`).join('');
}

/** Consulta o Jenkins pela API REST com usuário e API token (autenticação básica). */
export class JenkinsService {
  /** Etapa de builds já terminados: não muda mais, então não precisa buscar de novo. */
  private readonly finishedStages = new Map<string, JenkinsStage | null>();

  constructor(
    private readonly config: JenkinsConfigStore,
    private readonly fetchFn: FetchFn,
  ) {}

  async test(input: JenkinsConfigInput): Promise<JenkinsTestResult> {
    try {
      const credentials = this.config.resolve(input);
      const root = await this.get<{ jobs?: unknown[] }>(credentials, 'api/json?tree=jobs[name]');
      const count = Array.isArray(root.jobs) ? root.jobs.length : 0;
      return {
        ok: true,
        message: `Conectado. ${count} ${count === 1 ? 'item' : 'itens'} na raiz.`,
      };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * Último build dos jobs do repositório: os gravados no arquivo do projeto mais os que usam
   * algum remoto dele. Devolve também a lista para gravar, já com os novos detectados.
   */
  async status(
    remoteUrls: readonly string[],
    remoteNames: readonly string[],
    saved: readonly SavedJenkinsJob[],
  ): Promise<{ status: JenkinsStatus; detected: MatchedJob[] }> {
    const credentials = this.config.credentials();
    if (!credentials) return { status: { kind: 'unconfigured' }, detected: [] };
    try {
      const root = await this.get<{ jobs?: RawJob[] }>(credentials, `api/json?tree=${JOBS_TREE}`);
      const detected = matchJobs(root.jobs, remoteUrls, remoteNames);
      const { merged, unsaved } = mergeDetected(saved, detected);
      const entries = [
        ...merged.map((job) => ({ ...job, branch: job.branch as string | null })),
        ...unsaved,
      ];
      const jobs = await Promise.all(
        entries.map(async (entry): Promise<JenkinsJob> => {
          const path = entry.job.split('/');
          const raw = findJob(root.jobs, path);
          const url = jobUrl(credentials.url, path);
          const base = {
            name: entry.job,
            url,
            branch: entry.branch,
            origin: entry.origin,
            missing: !raw,
          };
          const build = raw ? summarize(raw) : null;
          if (!build) return { ...base, lastBuild: null };
          const buildUrl = `${url}${build.number}/`;
          const needsStage =
            build.building || (build.result !== null && build.result !== 'SUCCESS');
          const stage = needsStage ? await this.stage(credentials, buildUrl, build.building) : null;
          return { ...base, lastBuild: { ...build, url: buildUrl, stage } };
        }),
      );
      return { status: { kind: 'ok', jobs, checkedAt: Date.now() }, detected };
    } catch (error) {
      return {
        status: {
          kind: 'unreachable',
          message: error instanceof Error ? error.message : String(error),
        },
        detected: [],
      };
    }
  }

  /**
   * Confere o job digitado pelo usuário: precisa existir no Jenkins e não estar na lista.
   * Devolve o caminho normalizado (`pasta/job`).
   */
  async validateNewJob(input: string, saved: readonly SavedJenkinsJob[]): Promise<string> {
    const credentials = this.config.credentials();
    if (!credentials) throw new JenkinsError('Configure o Jenkins antes de adicionar jobs.');
    let path: string[];
    try {
      path = jobPathFromInput(input);
    } catch {
      path = [];
    }
    if (!path.length) throw new JenkinsError('Informe o nome do job como aparece no Jenkins.');
    const name = path.join('/');
    if (saved.some((job) => job.job === name)) {
      throw new JenkinsError(`O job ${name} já está na lista deste repositório.`);
    }
    try {
      await this.get(credentials, `${jobUrl('', path)}api/json?tree=name`);
    } catch (error) {
      if (error instanceof JenkinsError && error.message.includes('HTTP 404')) {
        throw new JenkinsError(`Job não encontrado no Jenkins: ${name}`);
      }
      throw error;
    }
    return name;
  }

  /** Só abre no navegador endereços do Jenkins configurado. */
  isJenkinsUrl(url: string): boolean {
    const base = this.config.view().url;
    return !!base && url.startsWith(base);
  }

  private async stage(
    credentials: JenkinsCredentials,
    buildUrl: string,
    building: boolean,
  ): Promise<JenkinsStage | null> {
    if (!building && this.finishedStages.has(buildUrl)) {
      return this.finishedStages.get(buildUrl) ?? null;
    }
    const relative = buildUrl.slice(credentials.url.length);
    let stage: JenkinsStage | null;
    try {
      stage = interestingStage(await this.get(credentials, `${relative}wfapi/describe`));
    } catch {
      // Sem o plugin Stage View (ou job que não é pipeline): mostra o build sem a etapa.
      stage = null;
    }
    if (!building) {
      if (this.finishedStages.size >= MAX_CACHED_STAGES) this.finishedStages.clear();
      this.finishedStages.set(buildUrl, stage);
    }
    return stage;
  }

  private async get<T>(credentials: JenkinsCredentials, path: string): Promise<T> {
    const auth = Buffer.from(`${credentials.user}:${credentials.token}`).toString('base64');
    let response: Response;
    try {
      response = await this.fetchFn(credentials.url + path, {
        headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new JenkinsError('Jenkins inacessível. Verifique se a VPN está ligada.');
    }
    if (response.status === 401 || response.status === 403) {
      throw new JenkinsError(
        `O Jenkins recusou o usuário ou o API token (HTTP ${response.status}).`,
      );
    }
    if (!response.ok) throw new JenkinsError(`O Jenkins respondeu HTTP ${response.status}.`);
    try {
      return (await response.json()) as T;
    } catch {
      throw new JenkinsError('A resposta não parece vir de um Jenkins. Confira o endereço.');
    }
  }
}

/**
 * Junta os detectados com os gravados. Novos com branch conhecida entram na lista; um
 * automático cuja branch mudou é atualizado; os manuais nunca são mexidos. Detectados sem
 * branch aparecem, mas só são gravados quando a branch for descoberta.
 */
export function mergeDetected(
  saved: readonly SavedJenkinsJob[],
  detected: readonly MatchedJob[],
): {
  merged: SavedJenkinsJob[];
  unsaved: { job: string; branch: null; origin: 'automatic' }[];
} {
  const merged = [...saved];
  const unsaved: { job: string; branch: null; origin: 'automatic' }[] = [];
  for (const found of detected) {
    const name = found.path.join('/');
    const index = merged.findIndex((job) => job.job === name);
    if (index === -1) {
      if (found.branch) merged.push({ job: name, branch: found.branch, origin: 'automatic' });
      else unsaved.push({ job: name, branch: null, origin: 'automatic' });
    } else if (
      merged[index].origin === 'automatic' &&
      found.branch &&
      found.branch !== merged[index].branch
    ) {
      merged[index] = { ...merged[index], branch: found.branch };
    }
  }
  return { merged, unsaved };
}
