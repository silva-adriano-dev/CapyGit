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
    'repo:info': () => REPO,
    'git:status': () => EMPTY_STATUS,
    'git:refs': () => EMPTY_REFS,
    'git:log': (request: { skip: number }) => logPages(request.skip),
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
});
