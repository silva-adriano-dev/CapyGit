import type { AppInfo } from './app-info';
import type { UpdateState } from './update';
import type { ProjectSettings } from './project-settings';
import type {
  JenkinsAddResult,
  JenkinsConfigInput,
  JenkinsConfigView,
  JenkinsJob,
  JenkinsLog,
  JenkinsRun,
  JenkinsStatus,
  JenkinsTestResult,
} from './jenkins';
import type { TerminalSession, TerminalShell } from './terminal';
import type { BitwardenItem, BitwardenStatus } from './bitwarden';
import type {
  GrafanaBranchState,
  GrafanaConfigInput,
  GrafanaConfigView,
  GrafanaDatasource,
  GrafanaLogResult,
  GrafanaQuery,
  GrafanaService,
  GrafanaTestResult,
  ProjectsExportResult,
  ProjectsImportResult,
} from './grafana';
import type {
  AddFolderResult,
  BranchSyncStatus,
  CheckoutKind,
  CommandLogEntry,
  Commit,
  CommitDetail,
  CommitMessage,
  ConflictInfo,
  ConflictSide,
  DiffTarget,
  FileContent,
  OpenRepoResult,
  OperationProgress,
  RecentRepo,
  RepoInfo,
  RepoRefs,
  ResetMode,
  StatusResult,
} from './git';

interface RepoRequest {
  readonly repoId: string;
}

/**
 * Contrato de todos os canais request/response entre renderer e main.
 * Cada novo canal entra aqui e em IPC_CHANNELS; preload e handlers são tipados a partir deste mapa.
 */
export interface IpcContract {
  'app:info': { request: void; response: AppInfo };
  /** Abre a outra versão do CapyGit, que passa a ser a padrão, e fecha esta. */
  /** Preferências da interface, comuns às duas versões; `null` se ainda não há arquivo. */
  'prefs:load': { request: void; response: Record<string, string> | null };
  /** Grava uma preferência (`capygit.*`); `value: null` apaga. */
  'prefs:set': { request: { key: string; value: string | null }; response: void };
  'update:state': { request: void; response: UpdateState };
  /** Procura uma versão nova no GitHub; se houver, já começa a baixar. */
  'update:check': { request: void; response: void };
  /** Fecha o app e instala a versão baixada. */
  'update:install': { request: void; response: void };
  /** Resposta ao `askpass:request`; `null` cancela e a operação do Git falha. */
  'askpass:answer': { request: { id: string; answer: string | null }; response: void };

  'repo:open': { request: void; response: OpenRepoResult };
  'repo:openPath': { request: { path: string }; response: OpenRepoResult };
  'repo:init': { request: { path?: string }; response: OpenRepoResult };
  'repo:clone': { request: { url: string }; response: OpenRepoResult };
  /** Escolhe uma pasta e põe na lista todos os repositórios dela e das subpastas diretas. */
  'repo:addFolder': { request: void; response: AddFolderResult };
  'repo:recent': { request: void; response: RecentRepo[] };
  'repo:forgetRecent': { request: { path: string }; response: RecentRepo[] };
  'repo:info': { request: RepoRequest; response: RepoInfo };
  'repo:close': { request: RepoRequest; response: void };
  'repo:reveal': { request: RepoRequest; response: void };
  /** Lê `.git/capygit.json` do repositório (ou o padrão, se não existir). */
  'repo:settings': { request: RepoRequest; response: ProjectSettings };
  /** Marca "Não perguntar novamente" para o push a uma branch protegida. */
  'repo:settingsDontAskPush': {
    request: RepoRequest & { target: string };
    response: ProjectSettings;
  };

  'git:log': { request: RepoRequest & { skip: number; limit: number }; response: Commit[] };
  'git:status': { request: RepoRequest; response: StatusResult };
  'git:refs': { request: RepoRequest; response: RepoRefs };
  'git:commitDetail': { request: RepoRequest & { sha: string }; response: CommitDetail };
  'git:diff': {
    request: RepoRequest & { target: DiffTarget; path: string; oldPath?: string };
    response: string;
  };
  'git:lastCommitMessage': { request: RepoRequest; response: CommitMessage };
  'git:fileContent': {
    request: RepoRequest & { target: DiffTarget; path: string };
    response: FileContent;
  };
  /** Grava um arquivo da working tree editado na interface. */
  'repo:writeFile': { request: RepoRequest & { path: string; content: string }; response: void };

  'git:stage': { request: RepoRequest & { paths: string[] }; response: void };
  'git:unstage': { request: RepoRequest & { paths: string[] }; response: void };
  'git:discard': {
    request: RepoRequest & { tracked: string[]; untracked: string[] };
    response: void;
  };
  'git:commit': {
    request: RepoRequest & CommitMessage & { amend: boolean };
    response: void;
  };
  'git:checkout': { request: RepoRequest & { ref: string; kind: CheckoutKind }; response: void };
  'git:branchCreate': {
    request: RepoRequest & { name: string; startPoint?: string; checkout: boolean };
    response: void;
  };
  /** Com `alsoRemote`, publica o nome novo e apaga o antigo no remoto. */
  'git:branchRename': {
    request: RepoRequest & { from: string; to: string; alsoRemote: boolean };
    response: void;
  };
  'git:branchDelete': { request: RepoRequest & { name: string; force: boolean }; response: void };
  /** Com `message`, cria uma tag anotada. */
  'git:tagCreate': {
    request: RepoRequest & { name: string; sha: string; message?: string };
    response: void;
  };
  /** Envia a tag ao remote padrão (origin ou o primeiro). */
  'git:tagPush': { request: RepoRequest & { name: string }; response: void };
  'git:tagDelete': { request: RepoRequest & { name: string }; response: void };
  'git:cherryPick': { request: RepoRequest & { sha: string }; response: void };
  'git:revert': { request: RepoRequest & { sha: string }; response: void };
  'git:reset': { request: RepoRequest & { sha: string; mode: ResetMode }; response: void };
  /** Merge de `ref` na branch atual. */
  'git:merge': { request: RepoRequest & { ref: string }; response: void };
  /** Rebase de `branch` (padrão: a atual) sobre `onto`. */
  'git:rebase': { request: RepoRequest & { onto: string; branch?: string }; response: void };
  /** Aponta a branch `name` (que não pode ser a atual) para `target`. */
  'git:branchMove': { request: RepoRequest & { name: string; target: string }; response: void };
  'git:conflictInfo': { request: RepoRequest & { path: string }; response: ConflictInfo };
  /** Resolve o arquivo inteiro com uma das versões (ou apaga, se ela não existe) e marca como resolvido. */
  'git:resolveSide': {
    request: RepoRequest & { path: string; side: ConflictSide };
    response: void;
  };
  /** Busca o remoto da branch e diz se ela está à frente, atrás ou se daria conflito. */
  'git:branchCheck': { request: RepoRequest & { branch: string }; response: BranchSyncStatus };
  /** Pull sem conflito (avanço ou merge limpo); recusa quando daria conflito. */
  'git:branchPull': { request: RepoRequest & { branch: string }; response: void };
  'git:branchPush': { request: RepoRequest & { branch: string; force: boolean }; response: void };
  'git:operationContinue': { request: RepoRequest; response: void };
  'git:operationAbort': { request: RepoRequest; response: void };
  'git:stashPush': {
    request: RepoRequest & { message?: string; includeUntracked: boolean };
    response: void;
  };
  'git:stashPop': { request: RepoRequest & { index: number }; response: void };
  'git:stashApply': { request: RepoRequest & { index: number }; response: void };
  'git:stashDrop': { request: RepoRequest & { index: number }; response: void };
  'git:stashRename': {
    request: RepoRequest & { index: number; message: string };
    response: void;
  };
  'git:fetch': { request: RepoRequest; response: void };
  /** Fetch automático: sem progresso e sem pedir credenciais. */
  'git:fetchBackground': { request: RepoRequest; response: void };
  'git:pull': { request: RepoRequest; response: void };
  'git:push': { request: RepoRequest; response: void };

  'jenkins:config': { request: void; response: JenkinsConfigView };
  'jenkins:saveConfig': { request: JenkinsConfigInput; response: JenkinsConfigView };
  /** Testa a conexão com os dados do formulário, antes de salvar. */
  'jenkins:test': { request: JenkinsConfigInput; response: JenkinsTestResult };
  /** Último build de cada job do Jenkins que usa um remoto deste repositório. */
  'jenkins:status': { request: RepoRequest; response: JenkinsStatus };
  /** Jobs do arquivo do projeto, sem ir ao Jenkins; `null` sem Jenkins configurado. */
  'jenkins:saved': { request: RepoRequest; response: JenkinsJob[] | null };
  /** Adiciona à mão um job (nome no Jenkins ou link) ligado a uma branch; recusa repetidos. */
  /** `job` aceita vários nomes separados por vírgula. */
  'jenkins:addJob': {
    request: RepoRequest & { job: string; branch: string };
    response: JenkinsAddResult;
  };
  /** Tira da lista um job adicionado à mão. */
  'jenkins:removeJob': { request: RepoRequest & { job: string }; response: void };
  /** Mostra ou esconde um job nas abas (fica gravado no arquivo do projeto). */
  'jenkins:setVisible': {
    request: RepoRequest & { job: string; visible: boolean };
    response: void;
  };
  /** Últimos builds do job com as etapas, para o quadro e a linha do tempo. */
  'jenkins:runs': { request: { jobUrl: string }; response: JenkinsRun[] };
  /** Final do console de um build. */
  'jenkins:log': { request: { buildUrl: string }; response: JenkinsLog };
  /** Abre um build no navegador; só aceita endereços do Jenkins configurado. */
  'jenkins:open': { request: { url: string }; response: void };
  /**
   * Grava num arquivo a lista de repositórios e tudo o que cada um tem salvo (Jenkins, Grafana,
   * push); `null` se cancelar. Nunca leva senhas nem tokens.
   */
  'projects:export': { request: void; response: ProjectsExportResult | null };
  /** Lê um arquivo exportado (o atual ou os antigos, só do Jenkins ou do Grafana). */
  'projects:import': { request: void; response: ProjectsImportResult | null };

  'grafana:config': { request: void; response: GrafanaConfigView };
  'grafana:saveConfig': { request: GrafanaConfigInput; response: GrafanaConfigView };
  /** Testa a conexão com os dados do formulário, antes de salvar. */
  'grafana:test': { request: GrafanaConfigInput; response: GrafanaTestResult };
  /** Bitwarden como origem da senha do Jenkins e do Grafana. Nenhum canal devolve senha. */
  'bitwarden:status': { request: void; response: BitwardenStatus };
  /** A sessão aberta fica só na memória do app, até fechar. */
  'bitwarden:unlock': { request: { password: string }; response: BitwardenStatus };
  /** Logins do cofre que batem com `query`; os do servidor de `url` vêm primeiro. */
  'bitwarden:search': { request: { query: string; url: string }; response: BitwardenItem[] };
  /** Serviços gravados da branch, já tentando achar no Loki os jobs do Jenkins sem serviço. */
  'grafana:services': { request: RepoRequest & { branch: string }; response: GrafanaBranchState };
  /** Fontes Loki que o usuário pode consultar. */
  'grafana:datasources': { request: void; response: GrafanaDatasource[] };
  'grafana:labels': { request: { datasource: string }; response: string[] };
  'grafana:labelValues': {
    request: { datasource: string; label: string };
    response: string[];
  };
  /** Grava o serviço da branch (substitui o do mesmo job do Jenkins ou do mesmo nome). */
  'grafana:saveService': { request: RepoRequest & { service: GrafanaService }; response: void };
  'grafana:removeService': {
    request: RepoRequest & { branch: string; name: string };
    response: void;
  };
  /** Job do Jenkins sem logs no Loki: a busca automática não pergunta mais por ele. */
  'grafana:ignoreJob': { request: RepoRequest & { jenkinsJob: string }; response: void };
  'grafana:query': { request: GrafanaQuery; response: GrafanaLogResult };
  /** Abre a mesma consulta no Explore do Grafana, no navegador. */
  'grafana:open': { request: GrafanaQuery; response: void };
  /** Shells encontrados no sistema; o primeiro é o padrão. */
  'terminal:shells': { request: void; response: TerminalShell[] };
  'terminal:create': {
    request: RepoRequest & { shellId: string; cols: number; rows: number };
    response: TerminalSession;
  };
  'terminal:write': { request: { id: string; data: string }; response: void };
  'terminal:resize': { request: { id: string; cols: number; rows: number }; response: void };
  'terminal:kill': { request: { id: string }; response: void };
  /** Texto da área de transferência, para colar no terminal. */
  'terminal:clipboard': { request: void; response: string };
}

/** Eventos main → renderer. */
/** Pedido de credencial do Git (usuário, senha ou token) repassado à interface. */
export interface AskpassRequest {
  readonly id: string;
  /** Texto que o Git mostraria no terminal, como "Password for 'https://user@github.com': ". */
  readonly prompt: string;
  /** Esconde o que é digitado (senha, token, passphrase). */
  readonly secret: boolean;
}

export interface IpcEvents {
  'askpass:request': AskpassRequest;
  'repo:changed': { repoId: string };
  'git:command': CommandLogEntry;
  'op:progress': OperationProgress;
  'update:state': UpdateState;
  /** Saída do terminal, em pedaços. */
  'terminal:data': { id: string; data: string };
  'terminal:exit': { id: string; code: number };
}

export type IpcChannel = keyof IpcContract;
export type IpcRequest<C extends IpcChannel> = IpcContract[C]['request'];
export type IpcResponse<C extends IpcChannel> = IpcContract[C]['response'];
export type IpcEvent = keyof IpcEvents;

export type InvokeArgs<C extends IpcChannel> = IpcRequest<C> extends void ? [] : [IpcRequest<C>];

/** Superfície exposta em `window.api` pelo preload. Só aceita os canais listados abaixo. */
export interface CapyGitApi {
  invoke<C extends IpcChannel>(channel: C, ...args: InvokeArgs<C>): Promise<IpcResponse<C>>;
  on<E extends IpcEvent>(event: E, listener: (payload: IpcEvents[E]) => void): () => void;
}

const channels: Record<IpcChannel, true> = {
  'app:info': true,
  'prefs:load': true,
  'prefs:set': true,
  'update:state': true,
  'update:check': true,
  'update:install': true,
  'askpass:answer': true,
  'repo:open': true,
  'repo:openPath': true,
  'repo:init': true,
  'repo:clone': true,
  'repo:addFolder': true,
  'repo:recent': true,
  'repo:forgetRecent': true,
  'repo:info': true,
  'repo:close': true,
  'repo:reveal': true,
  'repo:settings': true,
  'repo:settingsDontAskPush': true,
  'git:log': true,
  'git:status': true,
  'git:refs': true,
  'git:commitDetail': true,
  'git:diff': true,
  'git:lastCommitMessage': true,
  'git:fileContent': true,
  'repo:writeFile': true,
  'git:stage': true,
  'git:unstage': true,
  'git:discard': true,
  'git:commit': true,
  'git:checkout': true,
  'git:branchCreate': true,
  'git:branchRename': true,
  'git:branchDelete': true,
  'git:tagCreate': true,
  'git:tagPush': true,
  'git:tagDelete': true,
  'git:cherryPick': true,
  'git:revert': true,
  'git:reset': true,
  'git:merge': true,
  'git:rebase': true,
  'git:branchMove': true,
  'git:conflictInfo': true,
  'git:resolveSide': true,
  'git:branchCheck': true,
  'git:branchPull': true,
  'git:branchPush': true,
  'git:operationContinue': true,
  'git:operationAbort': true,
  'git:stashPush': true,
  'git:stashPop': true,
  'git:stashApply': true,
  'git:stashDrop': true,
  'git:stashRename': true,
  'git:fetch': true,
  'git:fetchBackground': true,
  'git:pull': true,
  'git:push': true,
  'jenkins:config': true,
  'jenkins:saveConfig': true,
  'jenkins:test': true,
  'jenkins:status': true,
  'jenkins:saved': true,
  'jenkins:open': true,
  'jenkins:addJob': true,
  'jenkins:removeJob': true,
  'jenkins:setVisible': true,
  'jenkins:runs': true,
  'jenkins:log': true,
  'projects:export': true,
  'projects:import': true,
  'grafana:config': true,
  'grafana:saveConfig': true,
  'grafana:test': true,
  'grafana:services': true,
  'bitwarden:status': true,
  'bitwarden:unlock': true,
  'bitwarden:search': true,
  'grafana:datasources': true,
  'grafana:labels': true,
  'grafana:labelValues': true,
  'grafana:saveService': true,
  'grafana:removeService': true,
  'grafana:ignoreJob': true,
  'grafana:query': true,
  'grafana:open': true,
  'terminal:shells': true,
  'terminal:create': true,
  'terminal:write': true,
  'terminal:resize': true,
  'terminal:kill': true,
  'terminal:clipboard': true,
};

const events: Record<IpcEvent, true> = {
  'askpass:request': true,
  'repo:changed': true,
  'git:command': true,
  'op:progress': true,
  'update:state': true,
  'terminal:data': true,
  'terminal:exit': true,
};

/** O `Record` acima obriga a listar todo canal do contrato: esquecer um quebra a compilação. */
export const IPC_CHANNELS: readonly IpcChannel[] = Object.keys(channels) as IpcChannel[];
export const IPC_EVENTS: readonly IpcEvent[] = Object.keys(events) as IpcEvent[];
