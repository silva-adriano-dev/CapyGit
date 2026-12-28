import { InjectionToken } from '@angular/core';
import type { AppInfo, CapyGitApi, IpcChannel } from '../../../../shared/types';

declare global {
  interface Window {
    /** Injetado pelo app (src-tauri/src/bridge.js); ausente quando a interface roda num navegador comum. */
    readonly api?: CapyGitApi;
  }
}

const BROWSER_APP_INFO: AppInfo = {
  name: 'CapyGit',
  version: 'dev',
  platform: 'browser',
  git: null,
};

const BROWSER_RESPONSES: Partial<Record<IpcChannel, unknown>> = {
  'app:info': BROWSER_APP_INFO,
  'repo:recent': [],
};

/** Permite abrir a interface com `ng serve` num navegador, fora do app, para trabalhar no layout. */
export const browserFallbackApi: CapyGitApi = {
  invoke: (async (channel: IpcChannel) => {
    if (channel in BROWSER_RESPONSES) return BROWSER_RESPONSES[channel];
    throw new Error('Disponível apenas no aplicativo desktop.');
  }) as CapyGitApi['invoke'],
  on: () => () => undefined,
};

export const CAPYGIT_API = new InjectionToken<CapyGitApi>('CAPYGIT_API', {
  providedIn: 'root',
  factory: () => window.api ?? browserFallbackApi,
});

/** Texto de um erro vindo do app (os do Rust já chegam como `Error` com a mensagem pronta). */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
