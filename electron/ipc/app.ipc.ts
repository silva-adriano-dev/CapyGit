import { app } from 'electron';
import type { AppVariants } from '../services/app/app-variant';
import { detectGit } from '../services/git/git-detector';
import { handle } from './handle';

export function registerAppIpc(variants: AppVariants): void {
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
}
