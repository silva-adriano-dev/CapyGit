import { app } from 'electron';
import type { AppVariants } from '../services/app/app-variant';
import type { PreferencesFile } from '../services/app/preferences';
import { detectGit } from '../services/git/git-detector';
import { handle } from './handle';

export function registerAppIpc(variants: AppVariants, preferences: PreferencesFile): void {
  handle('app:info', async () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    git: await detectGit(),
    alternate: variants.alternate(),
  }));
  // Abre a outra versão, que vira a padrão, e fecha esta.
  handle('app:switchVersion', async () => {
    variants.switchToOther();
    setTimeout(() => app.quit(), 300);
  });
  handle('prefs:load', async () => preferences.load());
  handle('prefs:set', async (request) => {
    const value = request?.value;
    if (typeof request?.key !== 'string' || (value !== null && typeof value !== 'string')) {
      throw new Error('Preferência inválida');
    }
    preferences.set(request.key, value);
  });
}
