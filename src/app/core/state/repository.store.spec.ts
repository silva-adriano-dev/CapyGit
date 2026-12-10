import { TestBed } from '@angular/core/testing';
import type { RepoInfo } from '../../../../shared/types';
import { fakeApi } from '../../testing/fake-api';
import { CAPYGIT_API } from '../api/capygit-api';
import { LOG_PAGE_SIZE, RepositoryStore } from './repository.store';

const REPO: RepoInfo = {
  id: '/r',
  path: '/r',
  name: 'r',
  currentBranch: 'main',
  isDetached: false,
  headSha: null,
  state: 'clean',
};

function repoAt(path: string): RepoInfo {
  return { ...REPO, id: path, path, name: path.slice(1) };
}

const EMPTY_STATUS = {
  branch: 'main',
  ahead: 0,
  behind: 0,
  staged: [],
  unstaged: [],
  conflicted: [],
};
const EMPTY_REFS = { branches: [], tags: [], remotes: [], stashes: [] };

function commits(count: number, offset = 0) {
  return Array.from({ length: count }, (_, i) => ({
    sha: (offset + i).toString(16).padStart(40, '0'),
    parents: [],
    authorName: 'A',
    authorEmail: 'a@x',
    authorDate: 0,
    subject: `c${offset + i}`,
    refs: [],
  }));
}

function setup(logPages: (skip: number) => ReturnType<typeof commits>) {
  const fake = fakeApi({
    'repo:recent': () => [],
    'repo:info': (request: { repoId: string }) => repoAt(request.repoId),
    'repo:openPath': (request: { path: string }) =>
      request.path === '/sumiu'
        ? Promise.reject(new Error('não existe'))
        : { kind: 'opened', repo: repoAt(request.path) },
    'git:status': () => EMPTY_STATUS,
    'git:refs': () => EMPTY_REFS,
    'git:log': (request: { skip: number }) => logPages(request.skip),
    'git:commitDetail': () => null,
    'repo:close': () => undefined,
  });
  TestBed.configureTestingModule({ providers: [{ provide: CAPYGIT_API, useValue: fake.api }] });
  return { store: TestBed.inject(RepositoryStore), fake };
}

describe('RepositoryStore', () => {
  it('carrega mais commits ao rolar e para quando acabam', async () => {
    const { store } = setup((skip) => (skip === 0 ? commits(LOG_PAGE_SIZE) : commits(10, skip)));
    await store.show(REPO);

    expect(store.hasMoreCommits()).toBe(true);
    await store.loadMoreCommits();

    expect(store.commits()).toHaveLength(LOG_PAGE_SIZE + 10);
    expect(store.hasMoreCommits()).toBe(false);
    expect(store.graph()).toHaveLength(LOG_PAGE_SIZE + 10);
  });

  it('ao revelar um commit antigo, carrega páginas até ele aparecer e o seleciona', async () => {
    const { store } = setup((skip) => commits(skip < 3 * LOG_PAGE_SIZE ? LOG_PAGE_SIZE : 5, skip));
    await store.show(REPO);
    const target = (2 * LOG_PAGE_SIZE + 7).toString(16).padStart(40, '0');

    await store.revealCommit(target);

    expect(store.commits()).toHaveLength(3 * LOG_PAGE_SIZE);
    expect(store.selection()).toEqual({ kind: 'commit', sha: target });
  });

  it('recarrega quando o main avisa que o repositório mudou', async () => {
    vi.useFakeTimers();
    try {
      const { store, fake } = setup(() => commits(1));
      await store.show(REPO);
      const before = fake.calls.filter((call) => call.channel === 'git:status').length;

      fake.emit('repo:changed', { repoId: '/r' });
      fake.emit('repo:changed', { repoId: '/outro' });
      await vi.advanceTimersByTimeAsync(500);

      expect(fake.calls.filter((call) => call.channel === 'git:status').length).toBe(before + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('limpa a seleção de commit que deixou de existir (ex.: após reset)', async () => {
    let page = commits(2);
    const { store } = setup(() => page);
    await store.show(REPO);
    store.selection.set({ kind: 'commit', sha: page[0].sha });

    page = commits(1, 1);
    await store.refresh();

    expect(store.selection()).toBeNull();
  });

  describe('abas', () => {
    beforeEach(() => localStorage.clear());

    it('cada repositório aberto ganha uma aba e o último fica ativo', async () => {
      const { store } = setup(() => commits(1));
      await store.show(repoAt('/a'));
      await store.show(repoAt('/b'));
      await store.show(repoAt('/a'));

      expect(store.tabs().map((tab) => tab.name)).toEqual(['a', 'b']);
      expect(store.repo()?.name).toBe('a');
    });

    it('fechar a aba ativa passa para a vizinha e fechar a última volta ao início', async () => {
      const { store, fake } = setup(() => commits(1));
      await store.show(repoAt('/a'));
      await store.show(repoAt('/b'));

      await store.closeTab('/b');
      expect(store.repo()?.name).toBe('a');
      expect(fake.calls.some((call) => call.channel === 'repo:close')).toBe(true);

      await store.closeTab('/a');
      expect(store.repo()).toBeNull();
      expect(store.tabs()).toEqual([]);
    });

    it('arrastar muda a aba de lugar e a ordem nova fica salva', async () => {
      const { store } = setup(() => commits(1));
      await store.show(repoAt('/a'));
      await store.show(repoAt('/b'));
      await store.show(repoAt('/c'));

      store.moveTab(2, 0);
      expect(store.tabs().map((tab) => tab.path)).toEqual(['/c', '/a', '/b']);
      expect(JSON.parse(localStorage.getItem('capygit.abas')!).paths).toEqual(['/c', '/a', '/b']);

      store.moveTab(0, 9);
      expect(store.tabs().map((tab) => tab.path)).toEqual(['/c', '/a', '/b']);
    });

    it('o "+" mostra o início sem fechar as abas', async () => {
      const { store } = setup(() => commits(1));
      await store.show(repoAt('/a'));
      await store.goHome();

      expect(store.repo()).toBeNull();
      expect(store.tabs()).toHaveLength(1);
    });

    it('reabre as abas da sessão anterior, ignorando as que não existem mais', async () => {
      localStorage.setItem(
        'capygit.abas',
        JSON.stringify({ paths: ['/a', '/sumiu', '/b'], active: '/b' }),
      );
      const { store } = setup(() => commits(1));
      await store.restoreTabs();

      expect(store.tabs().map((tab) => tab.name)).toEqual(['a', 'b']);
      expect(store.repo()?.name).toBe('b');
    });
  });
});
