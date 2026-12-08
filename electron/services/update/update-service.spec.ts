import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '../../../shared/types';
import {
  describeUpdateError,
  unsupportedReason,
  UpdateService,
  type Updater,
} from './update-service';

const INSTALLED = { packaged: true, platform: 'linux', portable: false } as const;

function fakeUpdater() {
  const emitter = new EventEmitter();
  const updater = Object.assign(emitter, {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    checkForUpdates: vi.fn(async (): Promise<unknown> => {
      emitter.emit('checking-for-update');
      return {};
    }),
    isUpdaterActive: vi.fn(() => true),
    quitAndInstall: vi.fn(),
  });
  return updater as typeof updater & Updater;
}

describe('UpdateService', () => {
  it('acompanha busca, download e instalação', async () => {
    const updater = fakeUpdater();
    const published: UpdateState[] = [];
    const service = new UpdateService(updater, INSTALLED, (state) => published.push(state));
    expect(updater.autoDownload).toBe(true);

    await service.check();
    updater.emit('update-available', { version: '0.3.0' });
    updater.emit('download-progress', { percent: 41.6 });
    updater.emit('update-downloaded', { version: '0.3.0' });

    expect(published).toEqual([
      { kind: 'checking' },
      { kind: 'downloading', version: '0.3.0', percent: 0 },
      { kind: 'downloading', version: '0.3.0', percent: 42 },
      { kind: 'ready', version: '0.3.0' },
    ]);
    await service.check();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    service.install();
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true);
  });

  it('não busca nada fora de uma instalação', async () => {
    const updater = fakeUpdater();
    const service = new UpdateService(updater, { ...INSTALLED, portable: true }, () => undefined);
    await service.check();
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    expect(service.current().kind).toBe('unsupported');
    expect(unsupportedReason({ ...INSTALLED, packaged: false })).toMatch(/código-fonte/);

    const inactive = fakeUpdater();
    inactive.isUpdaterActive.mockReturnValue(false);
    expect(new UpdateService(inactive, INSTALLED, () => undefined).current()).toMatchObject({
      kind: 'unsupported',
    });
  });

  it('transforma falhas da busca em estado de erro legível', async () => {
    const updater = fakeUpdater();
    updater.checkForUpdates.mockRejectedValueOnce(new Error('getaddrinfo ENOTFOUND github.com'));
    const service = new UpdateService(updater, INSTALLED, () => undefined);
    await service.check();
    expect(service.current()).toEqual({
      kind: 'error',
      message: 'Sem conexão com o GitHub para procurar atualizações.',
    });
    expect(describeUpdateError(new Error('Cannot find latest-linux.yml (404)'))).toMatch(
      /Nenhuma versão/,
    );
  });
});
