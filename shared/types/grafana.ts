/** Conexão com o Grafana como a interface a vê: a senha nunca volta para o renderer. */
export interface GrafanaConfigView {
  readonly url: string;
  readonly user: string;
  readonly hasPassword: boolean;
}

/** O que a interface envia para salvar ou testar; sem `password`, mantém a já salva. */
export interface GrafanaConfigInput {
  readonly url: string;
  readonly user: string;
  readonly password?: string;
}

export interface GrafanaTestResult {
  readonly ok: boolean;
  readonly message: string;
}

/** Fonte de dados Loki que o usuário pode consultar. */
export interface GrafanaDatasource {
  readonly uid: string;
  readonly name: string;
  readonly isDefault: boolean;
}

/** Serviço cujos logs uma aba "Grafana · branch" mostra, como fica em `.git/capygit.json`. */
export interface GrafanaService {
  readonly branch: string;
  /** Nome curto para a lista da aba (ex.: `loja-api-hmg`). */
  readonly name: string;
  /** `uid` da fonte Loki. */
  readonly datasource: string;
  /** Seletor LogQL, ex.: `{job="loja-hmg/loja-api-hmg"}`. */
  readonly query: string;
  /** Job do Jenkins de onde o serviço foi achado; `null` se foi adicionado à mão. */
  readonly jenkinsJob: string | null;
}

/** Job do Jenkins da branch cujo serviço não foi achado sozinho: a pessoa escolhe. */
export interface GrafanaPending {
  readonly jenkinsJob: string;
  /** Rótulo onde a busca olhou (ex.: `job`), para abrir a escolha já nele. */
  readonly label: string | null;
  /** Valores parecidos, do mais provável para o menos (vazio se nada parecido). */
  readonly candidates: readonly string[];
  /** Ambiente deduzido do job (ex.: `hmg`), para filtrar a lista. */
  readonly environment: string | null;
}

export type GrafanaBranchState =
  | { readonly kind: 'unconfigured' }
  | {
      readonly kind: 'unreachable';
      readonly message: string;
      readonly services: readonly GrafanaService[];
    }
  | {
      readonly kind: 'ok';
      readonly services: readonly GrafanaService[];
      readonly pending: readonly GrafanaPending[];
    };

export type GrafanaLevel = 'error' | 'warn' | 'info' | 'debug' | 'unknown';

export interface GrafanaLogLine {
  /** Instante em nanossegundos, como texto (não cabe num `number`). */
  readonly ts: string;
  /** Mesmo instante em milissegundos, para mostrar. */
  readonly time: number;
  readonly line: string;
  readonly level: GrafanaLevel;
  readonly labels: Readonly<Record<string, string>>;
}

export interface GrafanaQuery {
  readonly datasource: string;
  /** Seletor do serviço; os filtros abaixo são acrescentados a ele. */
  readonly query: string;
  readonly search?: string;
  readonly level?: 'error' | 'warn' | null;
  /** Início e fim em milissegundos. */
  readonly start: number;
  readonly end: number;
  readonly limit: number;
}

export interface GrafanaLogResult {
  /** Do mais novo para o mais antigo. */
  readonly lines: readonly GrafanaLogLine[];
  /** Veio o máximo pedido: pode haver mais antigos. */
  readonly more: boolean;
}

/** Resultado de importar: o que entrou e os repositórios do arquivo que não foram achados. */
export interface ListImportResult {
  readonly repositories: number;
  readonly items: number;
  readonly notFound: readonly string[];
}
