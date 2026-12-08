import { app } from 'electron';
import { detectGit } from '../services/git/git-detector';
import { handle } from './handle';

export function registerAppIpc(): void {
  handle('app:info', async () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    git: await detectGit(),
  }));
}
