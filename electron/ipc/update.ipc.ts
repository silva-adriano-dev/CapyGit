import type { UpdateService } from '../services/update/update-service';
import { handle } from './handle';

export function registerUpdateIpc(updates: UpdateService): void {
  handle('update:state', async () => updates.current());
  handle('update:check', () => updates.check());
  handle('update:install', async () => updates.install());
}
