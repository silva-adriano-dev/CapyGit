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
}

/** Job ligado ao repositório, como fica gravado em `.git/capygit.json`. */
export interface SavedJenkinsJob {
  /** Caminho do job no Jenkins, com as pastas (ex.: `loja/api-deploy`). */
  readonly job: string;
  readonly branch: string;
  /** `automatic`: achado pela URL do Git; `manual`: adicionado pelo usuário. */
  readonly origin: 'automatic' | 'manual';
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
