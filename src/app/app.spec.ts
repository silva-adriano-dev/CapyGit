import { TestBed } from '@angular/core/testing';
import type { AppInfo, Commit, RepoInfo, StatusResult } from '../../shared/types';
import { App } from './app';
import { CAPYGIT_API } from './core/api/capygit-api';
import { NotificationsStore } from './core/notifications/notifications.store';
import { RepositoryStore } from './core/state/repository.store';
import { fakeApi } from './testing/fake-api';

const BASE: AppInfo = { name: 'CapyGit', version: '0.1.0', platform: 'linux', git: null };

const REPO: RepoInfo = {
  id: '/tmp/projeto',
  path: '/tmp/projeto',
  name: 'projeto',
  currentBranch: 'main',
  isDetached: false,
  headSha: 'b'.repeat(40),
  state: 'clean',
};

const COMMITS: Commit[] = [
  {
    sha: 'b'.repeat(40),
    parents: ['a'.repeat(40)],
    authorName: 'Ana Souza',
    authorEmail: 'ana@x.com',
    authorDate: 1_700_000_000,
    subject: 'segundo commit',
    refs: [{ name: 'main', type: 'local', isHead: true }],
  },
  {
    sha: 'a'.repeat(40),
    parents: [],
    authorName: 'Ana Souza',
    authorEmail: 'ana@x.com',
    authorDate: 1_690_000_000,
    subject: 'commit inicial',
    refs: [],
  },
];

const DIRTY: StatusResult = {
  branch: 'main',
  ahead: 0,
  behind: 0,
  staged: [],
  unstaged: [{ path: 'src/app.ts', status: 'modified' }],
  conflicted: [],
};

async function render(handlers: Parameters<typeof fakeApi>[0]) {
  const fake = fakeApi({ 'repo:recent': () => [], ...handlers });
  await TestBed.configureTestingModule({
    imports: [App],
    providers: [{ provide: CAPYGIT_API, useValue: fake.api }],
  }).compileComponents();
  const fixture = TestBed.createComponent(App);
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
  return { fixture, screen: fixture.nativeElement as HTMLElement, fake };
}

describe('App', () => {
  beforeEach(() => localStorage.clear());

  it('adiciona de uma vez os repositórios de uma pasta', async () => {
    const recent = [
      { path: '/codigo/api', name: 'api', openedAt: 1 },
      { path: '/codigo/web', name: 'web', openedAt: 1 },
    ];
    const { fixture, screen, fake } = await render({
      'app:info': () => ({ ...BASE, git: { version: '2.43.0', supported: true } }),
      'repo:addFolder': () => ({ kind: 'added', found: 2, added: 1, recent }),
    });
    const card = [...screen.querySelectorAll<HTMLButtonElement>('.welcome__card')].find((item) =>
      item.textContent?.includes('Adicionar pasta'),
    );
    expect(card?.textContent).toContain('só o primeiro nível');
    card?.click();
    await vi.waitFor(() =>
      expect(
        TestBed.inject(RepositoryStore)
          .recent()
          .map((repo) => repo.name),
      ).toEqual(['api', 'web']),
    );
    await fixture.whenStable();
    expect(fake.calls.some((call) => call.channel === 'repo:addFolder')).toBe(true);
    expect(TestBed.inject(NotificationsStore).notifications().at(-1)?.message).toBe(
      '2 repositórios encontrados (1 já estava na lista).',
    );
  });

  it('mostra as boas-vindas com as ações habilitadas quando há Git', async () => {
    const { screen } = await render({
      'app:info': () => ({ ...BASE, git: { version: '2.43.0', supported: true } }),
    });

    expect(screen.querySelector('h1')?.textContent).toContain('Bem-vindo ao CapyGit');
    const cards = [...screen.querySelectorAll<HTMLButtonElement>('.welcome__card')];
    expect(cards.map((card) => card.disabled)).toEqual([false, false, false, false]);
    expect(screen.querySelector('app-status-bar')?.textContent).toContain('Git 2.43.0');
  });

  it('com a outra versão instalada, oferece trocar para ela', async () => {
    const { fixture, screen, fake } = await render({
      'app:info': () => ({ ...BASE, alternate: { variant: 'rust', name: 'CapyGit Rust' } }),
      'app:switchVersion': () => undefined,
    });
    const button = [...screen.querySelectorAll<HTMLButtonElement>('app-status-bar button')].find(
      (item) => item.textContent?.includes('Usar a versão Rust'),
    );

    expect(button?.title).toContain('Abre o CapyGit Rust e fecha este');
    button?.click();
    // Espera a chamada terminar antes de o teste acabar (em máquina lenta ela demora mais).
    await vi.waitFor(() =>
      expect(fake.calls.some((call) => call.channel === 'app:switchVersion')).toBe(true),
    );
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
  });

  it('sem a outra versão, não mostra a troca', async () => {
    const { screen } = await render({ 'app:info': () => BASE });
    expect(screen.querySelector('app-status-bar')?.textContent).not.toContain('Usar a versão');
  });

  it('avisa e bloqueia as ações quando o Git não está instalado', async () => {
    const { screen } = await render({ 'app:info': () => BASE });

    expect(screen.querySelector('[role="alert"]')?.textContent).toContain(
      'O Git não foi encontrado',
    );
    expect(screen.querySelector<HTMLButtonElement>('.welcome__card')?.disabled).toBe(true);
  });

  it('lista os repositórios recentes', async () => {
    const { screen } = await render({
      'app:info': () => ({ ...BASE, git: { version: '2.43.0', supported: true } }),
      'repo:recent': () => [{ path: '/tmp/projeto', name: 'projeto', openedAt: Date.now() }],
    });

    expect(screen.querySelector('.welcome__recent-name')?.textContent).toContain('projeto');
  });

  it('ao abrir um repositório mostra os commits, o WIP e o staging', async () => {
    const { fixture, screen } = await render({
      'app:info': () => ({ ...BASE, git: { version: '2.43.0', supported: true } }),
      'repo:info': () => REPO,
      'git:status': () => DIRTY,
      'git:refs': () => ({
        branches: [
          {
            name: 'main',
            isRemote: false,
            isCurrent: true,
            sha: COMMITS[0].sha,
            ahead: 0,
            behind: 0,
            upstreamGone: false,
          },
        ],
        tags: [],
        remotes: [],
        stashes: [],
      }),
      'git:log': () => COMMITS,
    });

    await TestBed.inject(RepositoryStore).show(REPO);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(screen.querySelector('app-tab-bar')?.textContent).toContain('projeto');
    expect(screen.querySelector('app-toolbar')?.textContent).toContain('main');
    // A rolagem virtual não desenha linhas no jsdom (a área visível tem tamanho zero).
    expect(screen.querySelector('app-commit-graph')).not.toBeNull();
    expect(TestBed.inject(RepositoryStore).changeCount()).toBe(1);
    expect(screen.querySelector('app-staging')?.textContent).toContain('Não preparadas (1)');
    expect(screen.querySelector('app-sidebar')?.textContent).toContain('main');
  });
});
