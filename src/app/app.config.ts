import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { CAPYGIT_API } from './core/api/capygit-api';
import { syncPreferences } from './core/preferences/preferences';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // As preferências comuns às duas versões chegam antes de qualquer tela ler o tema ou as abas.
    provideAppInitializer(() => syncPreferences(inject(CAPYGIT_API))),
  ],
};
