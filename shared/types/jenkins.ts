/** Conexão com o Jenkins como a interface a vê: o token nunca volta para o renderer. */
export interface JenkinsConfigView {
  readonly url: string;
  readonly user: string;
  readonly hasToken: boolean;
}

/** O que a interface envia para salvar ou testar; sem `token`, mantém o já salvo. */
export interface JenkinsConfigInput {
  readonly url: string;
  readonly user: string;
  readonly token?: string;
}

export interface JenkinsTestResult {
  readonly ok: boolean;
  readonly message: string;
}

export type JenkinsResult = 'SUCCESS' | 'FAILURE' | 'UNSTABLE' | 'ABORTED' | 'NOT_BUILT';

/** Etapa do pipeline (Stage View): a que está rodando ou a que falhou. */
export interface JenkinsStage {
  readonly name: string;
  readonly status: string;
}

/**
 * Etapa com tempos, como no Stage View. `status`: SUCCESS, FAILED, IN_PROGRESS,
 * PAUSED_PENDING_INPUT, ABORTED, UNSTABLE ou NOT_EXECUTED.
 */
export interface JenkinsStageDetail {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  /** Início, em milissegundos desde a época Unix (0 se ainda não começou). */
  readonly startTime: number;
  readonly duration: number;
}

/** Um build com todas as etapas, para o quadro dos últimos builds e a linha do tempo. */
export interface JenkinsRun {
  readonly number: number;
  readonly url: string;
  readonly status: string;
  readonly startTime: number;
  readonly duration: number;
  readonly stages: readonly JenkinsStageDetail[];
}

/** Final do console de um build, como o Jenkins mostra em "Console Output". */
export interface JenkinsLog {
  readonly text: string;
  /** O console era maior e só o final foi trazido. */
  readonly truncated: boolean;
  readonly building: boolean;
}

export interface JenkinsBuild {
  readonly number: number;
  readonly url: string;
  /** `null` enquanto o build ainda está rodando. */
  readonly result: JenkinsResult | null;
  readonly building: boolean;
  /** Início, em milissegundos desde a época Unix. */
  readonly timestamp: number;
  /** Duração em milissegundos (0 enquanto roda). */
  readonly duration: number;
  /** Duração estimada pelo Jenkins, para a barra de progresso. */
  readonly estimatedDuration: number;
  /** Etapa em andamento (se rodando) ou a que falhou; `null` se não há Stage View. */
  readonly stage: JenkinsStage | null;
  /** Todas as etapas do build, na ordem; vazio se não há Stage View. */
  readonly stages: readonly JenkinsStageDetail[];
}

/** Job ligado ao repositório, como fica gravado em `.git/capygit.json`. */
export interface SavedJenkinsJob {
  /** Caminho do job no Jenkins, com as pastas (ex.: `loja/api-deploy`). */
  readonly job: string;
  readonly branch: string;
  /** `automatic`: achado pela URL do Git; `manual`: adicionado pelo usuário. */
  readonly origin: 'automatic' | 'manual';
  /** Desmarcado em "Gerenciar jobs": continua no arquivo, mas não aparece nas abas. */
  readonly visible: boolean;
}

export interface JenkinsJob {
  /** Nome completo, com as pastas (ex.: `loja/api-deploy`). */
  readonly name: string;
  readonly url: string;
  /** Branch do Git que o job compila; `null` quando não deu para descobrir. */
  readonly branch: string | null;
  readonly origin: 'automatic' | 'manual';
  /** Gravado no arquivo, mas não existe (mais) no Jenkins. */
  readonly missing: boolean;
  readonly visible: boolean;
  readonly lastBuild: JenkinsBuild | null;
}

export interface JenkinsExportResult {
  readonly path: string;
  readonly repositories: number;
  readonly jobs: number;
}

export type JenkinsStatus =
  | { readonly kind: 'unconfigured' }
  | { readonly kind: 'unreachable'; readonly message: string }
  | { readonly kind: 'ok'; readonly jobs: readonly JenkinsJob[]; readonly checkedAt: number };

/** Resultado de adicionar vários jobs de uma vez: os que entraram e os recusados, com o motivo. */
export interface JenkinsAddResult {
  readonly added: readonly string[];
  readonly failed: readonly { readonly job: string; readonly message: string }[];
}
