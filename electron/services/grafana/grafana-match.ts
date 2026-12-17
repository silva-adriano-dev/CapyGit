import { environmentOf, environmentOfBranch, words } from '../../../shared/env/environments';
import type { GrafanaLevel, GrafanaLogLine } from '../../../shared/types';

/** Palavras de nome de job do Jenkins que não dizem nada sobre o serviço. */
const NOISE = new Set(['p', 'eks', 'k8s', 'deploy', 'build', 'pipeline', 'ci', 'cd', 'job']);

/** Rótulos do Loki que costumam separar os serviços, do mais provável para o menos. */
export const SERVICE_LABELS = ['job', 'service_name', 'app', 'container', 'service'] as const;

/**
 * Em que Loki procurar cada ambiente, na ordem. Os logs de teste ficam no Loki de
 * homologação (o de teste só vale se não houver um de homologação).
 */
const SOURCE_FALLBACK: Readonly<Record<string, readonly string[]>> = {
  prd: ['prd'],
  hmg: ['hmg'],
  tst: ['hmg', 'tst'],
  dev: ['dev', 'hmg'],
};

/**
 * Fonte Loki do ambiente, pelo nome (ex.: `loki-HMG` para hmg e tst, `Loki PROD` para prd).
 * Sem nenhuma com o ambiente no nome, vale a padrão do Grafana.
 */
export function sourceForEnvironment<T extends { name: string; isDefault: boolean }>(
  sources: readonly T[],
  environment: string | null,
): T | null {
  for (const env of environment ? (SOURCE_FALLBACK[environment] ?? [environment]) : []) {
    const found = sources.find((source) =>
      words(source.name).some((word) => environmentOf(word) === env),
    );
    if (found) return found;
  }
  return sources.find((source) => source.isDefault) ?? sources[0] ?? null;
}

/** Palavras sem separação (`maxEntregas` → `maxentregas`), para comparar com `max-entregas`. */
function compact(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export interface JobInfo {
  readonly environment: string | null;
  /** Palavras do job que descrevem o serviço (sem ambiente nem ruído). */
  readonly words: readonly string[];
}

/** `P-EKS-Loja-HMG-ApiPedidos` → ambiente `hmg`, palavras `loja api pedidos`. */
export function describeJob(job: string, branch: string): JobInfo {
  // Só o último trecho: as pastas do Jenkins costumam repetir o projeto.
  const last = job.split('/').pop() ?? job;
  const all = words(last);
  let environment: string | null = null;
  const kept: string[] = [];
  for (const word of all) {
    const env = environmentOf(word);
    if (env) environment ??= env;
    else if (!NOISE.has(word) && !kept.includes(word)) kept.push(word);
  }
  return { environment: environment ?? environmentOfBranch(branch), words: kept };
}

interface Scored {
  readonly value: string;
  readonly hits: number;
  readonly extra: number;
}

/**
 * Valores do rótulo (ex.: `loja-hmg/loja-api-pedidos-hmg`) que combinam com o job, do mais
 * provável para o menos. Ambiente diferente elimina; cada palavra do job achada no valor
 * soma; palavras do valor que o job não tem pesam contra, para preferir o mais exato.
 */
export function rankCandidates(values: readonly string[], job: JobInfo): string[] {
  if (!job.words.length) return [];
  const jobText = job.words.join('');
  const scored: Scored[] = [];
  for (const value of values) {
    const valueWords = words(value);
    const envs = new Set(valueWords.map(environmentOf).filter((env) => env !== null));
    if (job.environment && envs.size && !envs.has(job.environment)) continue;
    const valueText = compact(value);
    const hits = job.words.filter((word) => valueText.includes(word)).length;
    if (!hits) continue;
    // Do serviço (último trecho), as palavras que o job não explica: `schedule` em
    // `loja-api-schedule` quando o job é só `Loja-Api`.
    const service = words(value.split('/').pop() ?? value).filter((word) => !environmentOf(word));
    const extra = service.filter(
      (word) => !jobText.includes(word) && !job.words.some((jobWord) => word.includes(jobWord)),
    ).length;
    scored.push({ value, hits, extra });
  }
  return scored
    .sort((a, b) => b.hits - a.hits || a.extra - b.extra || a.value.localeCompare(b.value))
    .slice(0, 20)
    .map((item) => item.value);
}

/**
 * O melhor candidato quando não há dúvida: todas as palavras do job aparecem nele e nenhum
 * outro empata. Com dúvida, `null` (a pessoa escolhe).
 */
export function bestCandidate(values: readonly string[], job: JobInfo): string | null {
  if (!job.words.length) return null;
  const jobText = job.words.join('');
  const full = values.filter((value) => {
    const valueText = compact(value);
    return job.words.every((word) => valueText.includes(word));
  });
  const ranked = rankCandidates(full, job);
  if (!ranked.length) return null;
  if (ranked.length === 1) return ranked[0];
  const extra = (value: string) =>
    words(value.split('/').pop() ?? value).filter(
      (word) =>
        !environmentOf(word) &&
        !jobText.includes(word) &&
        !job.words.some((jobWord) => word.includes(jobWord)),
    ).length;
  return extra(ranked[0]) < extra(ranked[1]) ? ranked[0] : null;
}

/** `{job="loja-hmg/loja-api-hmg"}`, com aspas e barras escapadas. */
export function selector(label: string, value: string): string {
  return `{${label}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"}`;
}

/** Nome curto para a lista da aba: o último trecho do valor. */
export function serviceName(value: string): string {
  return value.split('/').pop() || value;
}

const LEVEL_FILTER = {
  error: '(?i)(error|fatal|critical|exception|panic|\\bcrit\\b|\\berr\\b)',
  warn: '(?i)(warn|warning)',
} as const;

function quote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Seletor do serviço + filtros de texto e de nível, em LogQL. */
export function buildExpression(
  query: string,
  search?: string,
  level?: 'error' | 'warn' | null,
): string {
  let expr = query.trim();
  const text = search?.trim();
  if (text) expr += ` |~ ${quote(`(?i)${escapeRegex(text)}`)}`;
  if (level) expr += ` |~ ${quote(LEVEL_FILTER[level])}`;
  return expr;
}

const LEVEL_LABELS = ['level', 'detected_level', 'severity', 'lvl', 'loglevel'];

function levelWord(value: string): GrafanaLevel | null {
  const word = value.toLowerCase();
  if (/^(err|error|fatal|crit|critical|panic|emerg|alert)/.test(word)) return 'error';
  if (/^warn/.test(word)) return 'warn';
  if (/^(info|information|notice)/.test(word)) return 'info';
  if (/^(debug|trace|dbug|verbose)/.test(word)) return 'debug';
  return null;
}

/** Nível da linha: pelo rótulo, se houver; senão pela primeira palavra de nível no texto. */
export function detectLevel(line: string, labels: Readonly<Record<string, string>>): GrafanaLevel {
  for (const key of LEVEL_LABELS) {
    const value = labels[key];
    if (value) {
      const level = levelWord(value);
      if (level) return level;
    }
  }
  const head = line.slice(0, 400);
  const json = /"(?:level|severity|lvl|@l)"\s*:\s*"([a-z]+)"/i.exec(head);
  if (json) return levelWord(json[1]) ?? 'unknown';
  const plain =
    /\b(FATAL|CRITICAL|CRIT|ERROR|ERR|EXCEPTION|WARNING|WARN|INFO|INFORMATION|DEBUG|TRACE|DBUG|fail|crit|error|warn|info|dbug|trce)\b/.exec(
      head,
    );
  if (plain) {
    const word = plain[1].toLowerCase();
    if (word === 'fail' || word === 'exception') return 'error';
    if (word === 'trce') return 'debug';
    return levelWord(word) ?? 'unknown';
  }
  return 'unknown';
}

interface Frame {
  schema?: { fields?: { name?: string; type?: string; labels?: Record<string, string> }[] };
  data?: { values?: unknown[][] };
}

function toLabels(value: unknown): Record<string, string> {
  if (typeof value === 'string') {
    try {
      return toLabels(JSON.parse(value));
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== 'object') return {};
  const labels: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') labels[key] = item;
  }
  return labels;
}

/**
 * Linhas de log da resposta do `/api/ds/query`. Aceita o formato atual (um quadro com as
 * colunas `labels`, `Time`, `Line`, `tsNs`) e o antigo (um quadro por série, rótulos no campo).
 */
export function parseFrames(body: unknown, maxLineChars = 20_000): GrafanaLogLine[] {
  const results = (body as { results?: Record<string, { frames?: Frame[]; error?: string }> })
    ?.results;
  if (!results || typeof results !== 'object') return [];
  const lines: GrafanaLogLine[] = [];
  for (const result of Object.values(results)) {
    if (result?.error) throw new Error(result.error);
    for (const frame of result?.frames ?? []) {
      const fields = frame.schema?.fields ?? [];
      const values = frame.data?.values ?? [];
      const index = (predicate: (field: (typeof fields)[number]) => boolean) =>
        fields.findIndex(predicate);
      const lineIndex = index((field) => field.name === 'Line' || field.name === 'line');
      const fallbackLine =
        lineIndex === -1 ? index((field) => field.type === 'string' && field.name !== 'id') : -1;
      const textIndex = lineIndex === -1 ? fallbackLine : lineIndex;
      const timeIndex = index((field) => field.type === 'time');
      const nsIndex = index((field) => field.name === 'tsNs');
      const labelsIndex = index((field) => field.name === 'labels');
      if (textIndex === -1 || timeIndex === -1) continue;
      const frameLabels = fields[textIndex].labels ?? {};
      const count = values[textIndex]?.length ?? 0;
      for (let row = 0; row < count; row++) {
        const rawLine = values[textIndex][row];
        const time = Number(values[timeIndex]?.[row]);
        if (typeof rawLine !== 'string' || !Number.isFinite(time)) continue;
        const ns = nsIndex === -1 ? undefined : values[nsIndex]?.[row];
        const labels = {
          ...frameLabels,
          ...(labelsIndex === -1 ? {} : toLabels(values[labelsIndex]?.[row])),
        };
        const line = rawLine.length > maxLineChars ? `${rawLine.slice(0, maxLineChars)}…` : rawLine;
        lines.push({
          ts: typeof ns === 'string' && /^\d+$/.test(ns) ? ns : `${Math.round(time)}000000`,
          time,
          line,
          level: detectLevel(line, labels),
          labels,
        });
      }
    }
  }
  return lines.sort((a, b) =>
    b.ts.length !== a.ts.length ? b.ts.length - a.ts.length : b.ts.localeCompare(a.ts),
  );
}

/** Endereço do Explore do Grafana com a mesma consulta e o mesmo período. */
export function exploreUrl(
  base: string,
  datasource: string,
  expr: string,
  start: number,
  end: number,
): string {
  const panes = {
    capy: {
      datasource,
      queries: [{ refId: 'A', expr, datasource: { type: 'loki', uid: datasource } }],
      range: { from: String(start), to: String(end) },
    },
  };
  return `${base}explore?schemaVersion=1&orgId=1&panes=${encodeURIComponent(JSON.stringify(panes))}`;
}
