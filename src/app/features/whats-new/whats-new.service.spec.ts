import { TestBed } from '@angular/core/testing';
import { Dialog } from '@angular/cdk/dialog';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppInfo } from '../../../../shared/types';
import { notesFor, RELEASE_NOTES } from './release-notes';
import { WhatsNewService } from './whats-new.service';

const info = (version: string, platform = 'linux'): AppInfo => ({
  name: 'CapyGit',
  version,
  platform,
  git: null,
});

describe('WhatsNewService', () => {
  const open = vi.fn();
  let service: WhatsNewService;

  beforeEach(() => {
    localStorage.clear();
    open.mockClear();
    TestBed.configureTestingModule({ providers: [{ provide: Dialog, useValue: { open } }] });
    service = TestBed.inject(WhatsNewService);
  });

  it('abre na primeira instalação e não repete na mesma versão', async () => {
    await service.showIfNew(info('0.9.0'));
    await service.showIfNew(info('0.9.0'));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('abre de novo depois de uma atualização', async () => {
    await service.showIfNew(info('0.8.0'));
    await service.showIfNew(info('0.9.0'));
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('não abre na interface rodando no navegador', async () => {
    await service.showIfNew(info('dev', 'browser'));
    expect(open).not.toHaveBeenCalled();
  });
});

describe('notesFor', () => {
  it('usa as notas da versão, ou as mais recentes quando ela não tem', () => {
    expect(notesFor('0.8.0')?.version).toBe('0.8.0');
    expect(notesFor('9.9.9')).toBe(RELEASE_NOTES[0]);
  });
});
