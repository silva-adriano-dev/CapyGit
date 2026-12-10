import { TestBed } from '@angular/core/testing';
import type { RepoInfo, RepoRefs, StatusResult } from '../../../../shared/types';
import { fakeApi } from '../../testing/fake-api';
import { CAPYGIT_API } from '../api/capygit-api';
import { NotificationsStore } from '../notifications/notifications.store';
import { elapsed, MIN_CHECK_AGE_MS, RemoteWatch } from './remote-watch';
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

const remoteBranch = (name: string) => ({
  name,
  isRemote: true,
  remote: 'origin',
  isCurrent: false,
  sha: 'a'.repeat(40),
  ahead: 0,
  behind: 0,
  upstreamGone: false,
});

function setup() {
  let behind = 0;
  let remoteNames = ['origin/main'];
  let fetchFails = false;
  const fake = fakeApi({
    'repo:recent': () => [],
    'repo:info': () => REPO,
    'git:status': (): StatusResult => ({
      branch: 'main',
      ahead: 0,
      behind,
      staged: [],
      unstaged: [],
      conflicted: [],
    }),
    'git:refs': (): RepoRefs => ({
      branches: remoteNames.map(remoteBranch),
      tags: [],
      remotes: [{ name: 'origin', fetchUrl: 'x', pushUrl: 'x' }],
      stashes: [],
    }),
    'git:log': () => [],
    'git:fetchBackground': () => (fetchFails ? Promise.reject(new Error('sem senha')) : undefined),
  });
  TestBed.configureTestingModule({ providers: [{ provide: CAPYGIT_API, useValue: fake.api }] });
  const store = TestBed.inject(RepositoryStore);
  const watch = TestBed.inject(RemoteWatch);
  const notifications = TestBed.inject(NotificationsStore);
  const fetches = () => fake.calls.filter((call) => call.channel === 'git:fetchBackground').length;
  return {
    store,
    watch,
    notifications,
    fetches,
    remoteMoves: (b: number, names: string[]) => ((behind = b), (remoteNames = names)),
    failFetch: () => (fetchFails = true),
  };
}

describe('RemoteWatch', () => {
  afterEach(() => vi.useRealTimers());

  it('não repete a verificação antes do intervalo mínimo e avisa o que chegou', async () => {
    vi.useFakeTimers();
    const { store, watch, notifications, fetches, remoteMoves } = setup();
    await store.show(REPO);
    await watch.checkIfStale();
    const first = fetches();
    expect(first).toBeGreaterThan(0);

    await watch.checkIfStale();
    expect(fetches()).toBe(first);

    remoteMoves(2, ['origin/main', 'origin/nova']);
    await vi.advanceTimersByTimeAsync(MIN_CHECK_AGE_MS + 1_000);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(10);
    expect(fetches()).toBe(first + 1);
    const messages = notifications.notifications().map((item) => item.message);
    expect(messages).toContain('2 commits novos para baixar em main');
    expect(messages).toContain('Branch nova no remoto: origin/nova');
  });

  it('falha em silêncio e mostra o erro no indicador', async () => {
    const { store, watch, failFetch } = setup();
    failFetch();
    await store.show(REPO);
    await watch.checkIfStale(0);
    expect(watch.error()).toBe('sem senha');
    expect(watch.label()).toBe('Não foi possível verificar o remoto');
  });

  it('verifica sozinho no intervalo escolhido enquanto a janela está visível', async () => {
    vi.useFakeTimers();
    localStorage.removeItem('capygit.verificarRemoto');
    const { store, watch, fetches } = setup();
    await store.show(REPO);
    await watch.checkIfStale();
    watch.setInterval(30);
    const before = fetches();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(fetches()).toBe(before + 1);
    expect(watch.label()).toMatch(/^Verificado (agora|há \d s)$/);

    watch.setInterval(0);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetches()).toBe(before + 1);
    expect(localStorage.getItem('capygit.verificarRemoto')).toBe('0');
    localStorage.removeItem('capygit.verificarRemoto');
  });

  it('formata o tempo desde a última verificação', () => {
    expect(elapsed(2_000)).toBe('agora');
    expect(elapsed(25_000)).toBe('há 25 s');
    expect(elapsed(5 * 60_000)).toBe('há 5 min');
    expect(elapsed(2 * 3_600_000)).toBe('há 2 h');
  });
});
