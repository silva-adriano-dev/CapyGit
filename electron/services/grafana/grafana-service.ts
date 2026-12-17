import type {
  GrafanaConfigInput,
  GrafanaDatasource,
  GrafanaLogResult,
  GrafanaPending,
  GrafanaQuery,
  GrafanaService as SavedService,
  GrafanaTestResult,
} from '../../../shared/types';
import type { FetchFn } from '../jenkins/jenkins-service';
import type { GrafanaConfigStore, GrafanaCredentials } from './grafana-config';
import {
  bestCandidate,
  buildExpression,
  describeJob,
  exploreUrl,
  parseFrames,
  rankCandidates,
  selector,
  SERVICE_LABELS,
  serviceName,
  sourceForEnvironment,
} from './grafana-match';

const TIMEOUT_MS = 15_000;
/** Rótulos e valores mudam pouco: guardados por 5 min para a busca automática não repetir. */
const CACHE_MS = 5 * 60_000;
/** Janela onde procurar rótulos: serviços de teste às vezes passam dias sem logar. */
const LABELS_WINDOW_MS = 7 * 24 * 3600_000;
export const MAX_LINES = 2000;

/** Falha ao falar com o Grafana, já com a mensagem para mostrar. */
export class GrafanaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GrafanaError';
  }
}

interface Cached<T> {
  readonly at: number;
  readonly value: T;
}

/** Resultado da busca automática: serviços novos para gravar e jobs sem serviço achado. */
export interface Suggestion {
  readonly found: SavedService[];
  readonly pending: GrafanaPending[];
}

/** Consulta o Grafana pela API HTTP com usuário e senha (autenticação básica). */
export class GrafanaService {
  private readonly cache = new Map<string, Cached<unknown>>();

  constructor(
    private readonly config: GrafanaConfigStore,
    private readonly fetchFn: FetchFn,
    private readonly now: () => number = Date.now,
  ) {}

  async test(input: GrafanaConfigInput): Promise<GrafanaTestResult> {
    try {
      const credentials = this.config.resolve(input);
      const user = await this.get<{ login?: unknown }>(credentials, 'api/user');
      const sources = await this.lokiSources(credentials);
      const who = typeof user.login === 'string' ? user.login : credentials.user;
      return {
        ok: true,
        message: sources.length
          ? `Conectado como ${who}. ${sources.length} ${sources.length === 1 ? 'fonte Loki encontrada' : 'fontes Loki encontradas'}.`
          : `Conectado como ${who}, mas nenhuma fonte Loki está disponível para este usuário.`,
      };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  isConfigured(): boolean {
    return this.config.credentials() !== null;
  }

  async datasources(): Promise<GrafanaDatasource[]> {
    return this.cached('datasources', () => this.lokiSources(this.require()));
  }

  async labels(datasource: string): Promise<string[]> {
    return this.cached(`labels:${datasource}`, async () => {
      const credentials = this.require();
      const range = this.range();
      const body = await this.lokiResource<{ data?: unknown }>(
        credentials,
        datasource,
        `labels?${range}`,
      );
      return strings(body.data).sort();
    });
  }

  async labelValues(datasource: string, label: string): Promise<string[]> {
    return this.cached(`values:${datasource}:${label}`, async () => {
      const credentials = this.require();
      const body = await this.lokiResource<{ data?: unknown }>(
        credentials,
        datasource,
        `label/${encodeURIComponent(label)}/values?${this.range()}`,
      );
      return strings(body.data).sort();
    });
  }

  /**
   * Tenta achar no Loki o serviço de cada job do Jenkins da branch que ainda não tem um. Só
   * grava quando não há dúvida; os outros voltam como pendentes, com os mais parecidos.
   */
  async suggest(
    branch: string,
    jenkinsJobs: readonly string[],
    services: readonly SavedService[],
    ignored: readonly string[],
  ): Promise<Suggestion> {
    const candidates = jenkinsJobs.filter((job) => !ignored.includes(job));
    const saved = (job: string) => services.find((service) => service.jenkinsJob === job);
    // Escolhas da pessoa nunca são refeitas; as automáticas, só se a fonte do ambiente mudou.
    if (!candidates.some((job) => saved(job)?.origin !== 'manual')) {
      return { found: [], pending: [] };
    }
    const sources = await this.datasources();
    const plan = candidates
      .map((jenkinsJob) => {
        const info = describeJob(jenkinsJob, branch);
        return { jenkinsJob, info, source: sourceForEnvironment(sources, info.environment) };
      })
      .filter(({ jenkinsJob, source }) => {
        const current = saved(jenkinsJob);
        return !current || (current.origin === 'automatic' && current.datasource !== source?.uid);
      });

    const found: SavedService[] = [];
    const pending: GrafanaPending[] = [];
    for (const { jenkinsJob, info, source } of plan) {
      if (!source) {
        pending.push({
          jenkinsJob,
          label: null,
          candidates: [],
          environment: info.environment,
          datasource: null,
        });
        continue;
      }
      const available = new Set(await this.labels(source.uid));
      const labels = SERVICE_LABELS.filter((label) => available.has(label));
      let match: { label: string; value: string } | null = null;
      let ranked: { label: string; values: string[] } | null = null;
      for (const label of labels) {
        const list = await this.labelValues(source.uid, label);
        const best = bestCandidate(list, info);
        if (best) {
          match = { label, value: best };
          break;
        }
        const close = rankCandidates(list, info);
        if (close.length && !ranked) ranked = { label, values: close };
      }
      if (match) {
        found.push({
          branch,
          name: serviceName(match.value),
          datasource: source.uid,
          query: selector(match.label, match.value),
          jenkinsJob,
          origin: 'automatic',
        });
      } else if (!saved(jenkinsJob)) {
        pending.push({
          jenkinsJob,
          label: ranked?.label ?? labels[0] ?? null,
          candidates: ranked?.values.slice(0, 10) ?? [],
          environment: info.environment,
          datasource: source.uid,
        });
      }
    }
    return { found, pending };
  }

  async query(request: GrafanaQuery): Promise<GrafanaLogResult> {
    const credentials = this.require();
    const limit = Math.max(1, Math.min(MAX_LINES, Math.round(request.limit)));
    const expr = buildExpression(request.query, request.search, request.level);
    const body = await this.post(credentials, 'api/ds/query', {
      queries: [
        {
          refId: 'A',
          datasource: { type: 'loki', uid: request.datasource },
          expr,
          queryType: 'range',
          maxLines: limit,
          direction: 'backward',
        },
      ],
      from: String(Math.round(request.start)),
      to: String(Math.round(request.end)),
    });
    let lines;
    try {
      lines = parseFrames(body);
    } catch (error) {
      throw new GrafanaError(
        `O Loki recusou a consulta: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return { lines: lines.slice(0, limit), more: lines.length >= limit };
  }

  /** Endereço do Explore com a mesma consulta; só para o Grafana configurado. */
  explore(request: GrafanaQuery): string {
    const credentials = this.require();
    return exploreUrl(
      credentials.url,
      request.datasource,
      buildExpression(request.query, request.search, request.level),
      request.start,
      request.end,
    );
  }

  url(): string {
    return this.config.view().url;
  }

  private require(): GrafanaCredentials {
    const credentials = this.config.credentials();
    if (!credentials) throw new GrafanaError('Configure o Grafana antes de ver os logs.');
    return credentials;
  }

  /** Início e fim (em nanossegundos) da janela onde procurar rótulos. */
  private range(): string {
    const end = this.now();
    return `start=${(end - LABELS_WINDOW_MS) * 1_000_000}&end=${end * 1_000_000}`;
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key) as Cached<T> | undefined;
    if (hit && this.now() - hit.at < CACHE_MS) return hit.value;
    const value = await load();
    this.cache.set(key, { at: this.now(), value });
    return value;
  }

  /** Fontes Loki: as configurações da interface listam as que o usuário pode consultar. */
  private async lokiSources(credentials: GrafanaCredentials): Promise<GrafanaDatasource[]> {
    const settings = await this.get<{ datasources?: Record<string, unknown> }>(
      credentials,
      'api/frontend/settings',
    );
    const sources: GrafanaDatasource[] = [];
    for (const [name, raw] of Object.entries(settings.datasources ?? {})) {
      const source = raw as { type?: unknown; uid?: unknown; isDefault?: unknown; name?: unknown };
      if (source?.type !== 'loki' || typeof source.uid !== 'string') continue;
      sources.push({
        uid: source.uid,
        name: typeof source.name === 'string' ? source.name : name,
        isDefault: source.isDefault === true,
      });
    }
    return sources.sort(
      (a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name),
    );
  }

  /** Recurso do Loki pela API nova do Grafana; nas versões antigas, pelo proxy. */
  private async lokiResource<T>(
    credentials: GrafanaCredentials,
    datasource: string,
    path: string,
  ): Promise<T> {
    const uid = encodeURIComponent(datasource);
    try {
      return await this.get<T>(credentials, `api/datasources/uid/${uid}/resources/${path}`);
    } catch (error) {
      if (!(error instanceof NotFound)) throw error;
      return this.get<T>(credentials, `api/datasources/proxy/uid/${uid}/loki/api/v1/${path}`);
    }
  }

  private async get<T>(credentials: GrafanaCredentials, path: string): Promise<T> {
    const response = await this.request(credentials, path, { method: 'GET' });
    return (await response.json()) as T;
  }

  private async post(credentials: GrafanaCredentials, path: string, body: unknown) {
    const response = await this.request(credentials, path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    });
    return (await response.json()) as unknown;
  }

  private async request(
    credentials: GrafanaCredentials,
    path: string,
    init: RequestInit,
  ): Promise<Response> {
    const auth = Buffer.from(`${credentials.user}:${credentials.password}`).toString('base64');
    let response: Response;
    try {
      response = await this.fetchFn(credentials.url + path, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          Authorization: `Basic ${auth}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new GrafanaError('Grafana inacessível. Verifique o endereço e se a VPN está ligada.');
    }
    if (response.status === 401) {
      throw new GrafanaError('O Grafana recusou o usuário ou a senha (HTTP 401).');
    }
    if (response.status === 403) {
      throw new GrafanaError('Seu usuário do Grafana não tem acesso a isso (HTTP 403).');
    }
    if (response.status === 404) throw new NotFound();
    if (!response.ok) {
      const detail = await errorDetail(response);
      throw new GrafanaError(`O Grafana respondeu HTTP ${response.status}${detail}.`);
    }
    return response;
  }
}

class NotFound extends GrafanaError {
  constructor() {
    super('O Grafana não encontrou o recurso pedido (HTTP 404).');
  }
}

async function errorDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      message?: unknown;
      error?: unknown;
      results?: Record<string, { error?: unknown }>;
    };
    const fromResults = Object.values(body.results ?? {}).find(
      (result) => typeof result?.error === 'string',
    )?.error;
    const message = typeof body.message === 'string' ? body.message : (body.error ?? fromResults);
    return typeof message === 'string' && message ? `: ${message.slice(0, 300)}` : '';
  } catch {
    return '';
  }
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item !== '')
    : [];
}
