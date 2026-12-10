import { TestBed } from '@angular/core/testing';
import type { ProjectSettings, RepoInfo } from '../../../../shared/types';
import { fakeApi } from '../../testing/fake-api';
import { CAPYGIT_API } from '../api/capygit-api';
import { ProtectedBranches } from './protected-branches';
import { RepositoryStore } from './repository.store';

const REPO: RepoInfo = {
  id: '/r',
  path: '/r',
  name: 'r',
  currentBranch: 'main',
  isDetached: false,
  headSha: null,
  state: 'clean',
};

describe('ProtectedBranches', () => {
  it('pede confirmação para as branches do arquivo do projeto, até o usuário dispensar', async () => {
    let settings: ProjectSettings = {
      confirmPushTo: ['develop', 'develop-teste', 'master'],
      dontAskPushTo: [],
    };
    const fake = fakeApi({
      'repo:settings': () => settings,
      'repo:settingsDontAskPush': (request: { target: string }) =>
        (settings = { ...settings, dontAskPushTo: [...settings.dontAskPushTo, request.target] }),
    });
    TestBed.configureTestingModule({ providers: [{ provide: CAPYGIT_API, useValue: fake.api }] });
    TestBed.inject(RepositoryStore).repo.set(REPO);
    const branches = TestBed.inject(ProtectedBranches);

    expect(await branches.needsConfirmation('develop')).toBe(true);
    expect(await branches.needsConfirmation('develop-teste')).toBe(true);
    expect(await branches.needsConfirmation('Master')).toBe(true);
    expect(await branches.needsConfirmation('main')).toBe(false);
    expect(await branches.needsConfirmation('feature/develop')).toBe(false);

    await branches.dontAskAgain('master');
    expect(await branches.needsConfirmation('master')).toBe(false);
    expect(await branches.needsConfirmation('develop')).toBe(true);
    expect(fake.calls).toContainEqual({
      channel: 'repo:settingsDontAskPush',
      request: { repoId: '/r', target: 'master' },
    });
  });
});
