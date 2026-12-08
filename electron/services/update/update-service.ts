import type { UpdateState } from '../../../shared/types';

/** O pedaço do `autoUpdater` do electron-updater que o serviço usa. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  /** Falso quando o formato instalado não se atualiza (ex.: pasta descompactada no Linux). */
  isUpdaterActive(): boolean;
  on(event: 'checking-for-update', listener: () => void): unknown;
  on(event: 'update-available', listener: (info: { version: string }) => void): unknown;
  on(event: 'update-not-available', listener: () => void): unknown;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown;
  on(event: 'update-downloaded', listener: (info: { version: string }) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export interface UpdateEnvironment {
  readonly packaged: boolean;
  readonly platform: NodeJS.Platform;
  /** Definida pelo executável portátil do Windows, que não tem instalador para se atualizar. */
  readonly portable: boolean;
}

export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 15_000;

/** Por que o app não pode se atualizar sozinho aqui, ou `null` quando pode. */
export function unsupportedReason(environment: UpdateEnvironment): string | null {
  if (!environment.packaged) return 'Rodando do código-fonte: atualize pelo git.';
  if (environment.portable)
    return 'A versão portátil não se atualiza sozinha: baixe a nova no GitHub.';
  if (environment.platform === 'darwin') return 'Atualização automática indisponível no macOS.';
  return null;
}

/** Mensagem curta para erros comuns do electron-updater (rede, release sem os arquivos de update). */
export function describeUpdateError(error: Error): string {
  const message = error.message ?? String(error);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|net::ERR_/i.test(message))
    return 'Sem conexão com o GitHub para procurar atualizações.';
  if (/latest(-linux)?\.yml|404/i.test(message))
    return 'Nenhuma versão com atualização automática publicada ainda.';
  return message.split('\n')[0];
}

/**
 * Procura versões novas nos releases do GitHub, baixa em segundo plano e avisa o renderer.
 * A instalação acontece quando a pessoa reinicia pelo app ou ao fechar o app.
 */
export class UpdateService {
  private state: UpdateState;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly updater: Updater | null,
    environment: UpdateEnvironment,
    private readonly publish: (state: UpdateState) => void,
  ) {
    const reason = !updater
      ? 'Atualizador indisponível.'
      : (unsupportedReason(environment) ??
        (updater.isUpdaterActive()
          ? null
          : 'Este formato de instalação não se atualiza sozinho: use o instalador, o AppImage ou o .deb.'));
    this.state = reason ? { kind: 'unsupported', reason } : { kind: 'idle', checkedAt: null };
    if (!reason && updater) this.listen(updater);
  }

  current(): UpdateState {
    return this.state;
  }

  get supported(): boolean {
    return this.state.kind !== 'unsupported';
  }

  /** Primeira busca logo depois de abrir e depois a cada 6 horas. */
  start(): void {
    if (!this.supported || this.timer) return;
    setTimeout(() => void this.check(), FIRST_CHECK_DELAY_MS);
    this.timer = setInterval(() => void this.check(), CHECK_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async check(): Promise<void> {
    // Já baixada ou baixando: buscar de novo só repetiria o download.
    if (!this.updater || !this.supported) return;
    if (['checking', 'downloading', 'ready'].includes(this.state.kind)) return;
    try {
      // `null` quando o electron-updater desistiu sem emitir evento nenhum.
      if ((await this.updater.checkForUpdates()) === null)
        this.set({ kind: 'idle', checkedAt: Date.now() });
    } catch (error) {
      this.set({ kind: 'error', message: describeUpdateError(error as Error) });
    }
  }

  install(): void {
    if (this.updater && this.state.kind === 'ready') this.updater.quitAndInstall(false, true);
  }

  private listen(updater: Updater): void {
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.on('checking-for-update', () => this.set({ kind: 'checking' }));
    updater.on('update-not-available', () => this.set({ kind: 'idle', checkedAt: Date.now() }));
    updater.on('update-available', (info) =>
      this.set({ kind: 'downloading', version: info.version, percent: 0 }),
    );
    updater.on('download-progress', (progress) => {
      if (this.state.kind === 'downloading')
        this.set({ ...this.state, percent: Math.round(progress.percent) });
    });
    updater.on('update-downloaded', (info) => this.set({ kind: 'ready', version: info.version }));
    updater.on('error', (error) =>
      this.set({ kind: 'error', message: describeUpdateError(error) }),
    );
  }

  private set(state: UpdateState): void {
    this.state = state;
    this.publish(state);
  }
}
