import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DEFAULT_CONFIRM_PUSH_TO,
  type GrafanaService,
  type ProjectSettings,
  type SavedJenkinsJob,
} from '../../../shared/types';
import { runGit } from '../git/git-runner';

/** Nome do arquivo, dentro da pasta `.git` do repositório: nunca vira alteração nem commit. */
export const SETTINGS_FILE = 'capygit.json';

/** Formato do arquivo, com chaves legíveis para quem quiser editar à mão. */
interface SettingsFile {
  push?: {
    /** Branches de destino que pedem confirmação antes do push. */
    confirmarBranches?: unknown;
    /** Branches para as quais o usuário marcou "Não perguntar novamente". */
    naoPerguntar?: unknown;
  };
  jenkins?: {
    /** `{ job, branch, origem: 'automatico' | 'manual', exibir? }`, sem repetir o mesmo job. */
    jobs?: unknown;
    /** Jobs detectados que o usuário excluiu: a detecção automática não os traz de volta. */
    ignorados?: unknown;
  };
  grafana?: {
    /** `{ branch, nome, fonte, consulta, jobJenkins? }`: o serviço cujos logs a aba mostra. */
    servicos?: unknown;
    /** Jobs do Jenkins sem logs no Loki: a busca automática não pergunta mais por eles. */
    ignorados?: unknown;
  };
  [other: string]: unknown;
}

async function settingsPath(root: string): Promise<string> {
  // Lido a cada consulta ao Jenkins: não polui o console de comandos.
  const gitDir = (await runGit(root, ['rev-parse', '--absolute-git-dir'], { quiet: true })).trim();
  return join(gitDir, SETTINGS_FILE);
}

async function readFileSafe(path: string): Promise<SettingsFile> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as SettingsFile)
      : {};
  } catch {
    // Sem arquivo (ou corrompido): usa o padrão; a próxima gravação o recria.
    return {};
  }
}

function names(value: unknown): string[] | null {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    : null;
}

export async function readProjectSettings(root: string): Promise<ProjectSettings> {
  const file = await readFileSafe(await settingsPath(root));
  return {
    confirmPushTo: names(file.push?.confirmarBranches) ?? [...DEFAULT_CONFIRM_PUSH_TO],
    dontAskPushTo: names(file.push?.naoPerguntar) ?? [],
  };
}

/** Grava "Não perguntar novamente" para `target`, preservando o resto do arquivo. */
export async function dontAskPushTo(root: string, target: string): Promise<ProjectSettings> {
  const path = await settingsPath(root);
  const file = await readFileSafe(path);
  const current = await readProjectSettings(root);
  const dontAsk = [...new Set([...current.dontAskPushTo, target])];
  const next: SettingsFile = {
    ...file,
    push: { ...file.push, confirmarBranches: current.confirmPushTo, naoPerguntar: dontAsk },
  };
  await writeSettings(path, next);
  return { confirmPushTo: current.confirmPushTo, dontAskPushTo: dontAsk };
}

/** Grava num temporário e renomeia: o arquivo nunca fica pela metade. */
async function writeSettings(path: string, file: SettingsFile): Promise<void> {
  const temporary = `${path}.tmp`;
  await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
  await rename(temporary, path);
}

export function parseJenkinsJobs(value: unknown): SavedJenkinsJob[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const jobs: SavedJenkinsJob[] = [];
  for (const item of value as {
    job?: unknown;
    branch?: unknown;
    origem?: unknown;
    exibir?: unknown;
  }[]) {
    if (typeof item?.job !== 'string' || !item.job.trim() || seen.has(item.job)) continue;
    if (typeof item.branch !== 'string' || !item.branch.trim()) continue;
    seen.add(item.job);
    jobs.push({
      job: item.job,
      branch: item.branch,
      origin: item.origem === 'manual' ? 'manual' : 'automatic',
      visible: item.exibir !== false,
    });
  }
  return jobs;
}

/** Jobs do Jenkins ligados ao repositório (detectados e adicionados à mão). */
export async function readJenkinsJobs(root: string): Promise<SavedJenkinsJob[]> {
  const file = await readFileSafe(await settingsPath(root));
  return parseJenkinsJobs(file.jenkins?.jobs);
}

/** Substitui a lista de jobs do Jenkins, preservando o resto do arquivo. */
export async function writeJenkinsJobs(
  root: string,
  jobs: readonly SavedJenkinsJob[],
): Promise<void> {
  const path = await settingsPath(root);
  const file = await readFileSafe(path);
  await writeSettings(path, {
    ...file,
    jenkins: {
      ...file.jenkins,
      jobs: jobs.map((job) => ({
        job: job.job,
        branch: job.branch,
        origem: job.origin === 'manual' ? 'manual' : 'automatico',
        // Só aparece no arquivo quando o job foi escondido.
        ...(job.visible ? {} : { exibir: false }),
      })),
    },
  });
}

/** Jobs automáticos excluídos pelo usuário. */
export async function readJenkinsIgnored(root: string): Promise<string[]> {
  const file = await readFileSafe(await settingsPath(root));
  return names(file.jenkins?.ignorados) ?? [];
}

/** Substitui a lista de ignorados, preservando o resto do arquivo; vazia some do arquivo. */
export async function writeJenkinsIgnored(root: string, ignored: readonly string[]): Promise<void> {
  const path = await settingsPath(root);
  const file = await readFileSafe(path);
  const jenkins = { ...file.jenkins };
  if (ignored.length) jenkins.ignorados = [...new Set(ignored)];
  else delete jenkins.ignorados;
  await writeSettings(path, { ...file, jenkins });
}

export function parseGrafanaServices(value: unknown): GrafanaService[] {
  if (!Array.isArray(value)) return [];
  const services: GrafanaService[] = [];
  for (const item of value as {
    branch?: unknown;
    nome?: unknown;
    fonte?: unknown;
    consulta?: unknown;
    jobJenkins?: unknown;
  }[]) {
    if (typeof item?.branch !== 'string' || !item.branch.trim()) continue;
    if (typeof item.nome !== 'string' || !item.nome.trim()) continue;
    if (typeof item.fonte !== 'string' || !item.fonte.trim()) continue;
    if (typeof item.consulta !== 'string' || !item.consulta.trim()) continue;
    const jenkinsJob =
      typeof item.jobJenkins === 'string' && item.jobJenkins ? item.jobJenkins : null;
    // Um serviço por job do Jenkins e um nome por branch.
    if (
      services.some(
        (other) =>
          other.branch === item.branch &&
          (other.name === item.nome || (jenkinsJob && other.jenkinsJob === jenkinsJob)),
      )
    )
      continue;
    services.push({
      branch: item.branch,
      name: item.nome,
      datasource: item.fonte,
      query: item.consulta,
      jenkinsJob,
    });
  }
  return services;
}

/** Serviços do Grafana (logs do Loki) ligados às branches do repositório. */
export async function readGrafanaServices(root: string): Promise<GrafanaService[]> {
  const file = await readFileSafe(await settingsPath(root));
  return parseGrafanaServices(file.grafana?.servicos);
}

/** Substitui a lista de serviços do Grafana, preservando o resto do arquivo. */
export async function writeGrafanaServices(
  root: string,
  services: readonly GrafanaService[],
): Promise<void> {
  const path = await settingsPath(root);
  const file = await readFileSafe(path);
  await writeSettings(path, {
    ...file,
    grafana: {
      ...file.grafana,
      servicos: services.map((service) => ({
        branch: service.branch,
        nome: service.name,
        fonte: service.datasource,
        consulta: service.query,
        ...(service.jenkinsJob ? { jobJenkins: service.jenkinsJob } : {}),
      })),
    },
  });
}

/** Jobs do Jenkins marcados como "sem logs no Loki". */
export async function readGrafanaIgnored(root: string): Promise<string[]> {
  const file = await readFileSafe(await settingsPath(root));
  return names(file.grafana?.ignorados) ?? [];
}

export async function writeGrafanaIgnored(root: string, ignored: readonly string[]): Promise<void> {
  const path = await settingsPath(root);
  const file = await readFileSafe(path);
  const grafana = { ...file.grafana };
  if (ignored.length) grafana.ignorados = [...new Set(ignored)];
  else delete grafana.ignorados;
  await writeSettings(path, { ...file, grafana });
}

/**
 * Junta um serviço à lista: substitui o da mesma branch com o mesmo job do Jenkins ou o
 * mesmo nome, e acrescenta se for novo.
 */
export function upsertGrafanaService(
  services: readonly GrafanaService[],
  service: GrafanaService,
): GrafanaService[] {
  const same = (other: GrafanaService) =>
    other.branch === service.branch &&
    (other.name === service.name ||
      (!!service.jenkinsJob && other.jenkinsJob === service.jenkinsJob));
  return [...services.filter((other) => !same(other)), service];
}
