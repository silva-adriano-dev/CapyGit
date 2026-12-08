import { describe, expect, it } from 'vitest';
import {
  parseBranches,
  parseDecorations,
  parseLog,
  parseNameStatus,
  parseProgress,
  parseRemotes,
  parseStashes,
  parseStatus,
  parseTags,
} from './parsers';

const F = '\x1f';
const R = '\x1e';

describe('parseLog', () => {
  it('lê commits com pais, autor e refs', () => {
    const output =
      `aaa${F}bbb ccc${F}Ana${F}ana@x.com${F}1700000000${F}Merge: a | b${F}HEAD -> refs/heads/main${R}\n` +
      `bbb${F}${F}Bia${F}bia@x.com${F}1690000000${F}inicial${F}${R}\n`;

    const commits = parseLog(output);

    expect(commits).toHaveLength(2);
    expect(commits[0]).toMatchObject({
      sha: 'aaa',
      parents: ['bbb', 'ccc'],
      authorName: 'Ana',
      authorDate: 1700000000,
      subject: 'Merge: a | b',
      refs: [{ name: 'main', type: 'local', isHead: true }],
    });
    expect(commits[1].parents).toEqual([]);
  });
});

describe('parseDecorations', () => {
  it('distingue branch local com barra de branch remota', () => {
    expect(
      parseDecorations(
        'HEAD -> refs/heads/feature/login, refs/remotes/origin/feature/login, refs/remotes/origin/HEAD, tag: refs/tags/v1.0',
      ),
    ).toEqual([
      { name: 'feature/login', type: 'local', isHead: true },
      { name: 'origin/feature/login', type: 'remote', remote: 'origin' },
      { name: 'v1.0', type: 'tag' },
    ]);
  });

  it('reconhece HEAD destacado', () => {
    expect(parseDecorations('HEAD')).toEqual([{ name: 'HEAD', type: 'head' }]);
  });
});

describe('parseStatus', () => {
  it('separa staged, unstaged, conflitos e não rastreados', () => {
    const output = [
      '# branch.oid abc',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
      '1 M. N... 100644 100644 100644 a a src/com espaço.ts',
      '1 .M N... 100644 100644 100644 a a README.md',
      '2 R. N... 100644 100644 100644 a a R100 novo.ts',
      'velho.ts',
      'u UU N... 100644 100644 100644 100644 a b c conflito.ts',
      '? solto.txt',
      '',
    ].join('\0');

    const status = parseStatus(output);

    expect(status).toMatchObject({ branch: 'main', upstream: 'origin/main', ahead: 2, behind: 1 });
    expect(status.staged).toEqual([
      { path: 'src/com espaço.ts', status: 'modified' },
      { path: 'novo.ts', oldPath: 'velho.ts', status: 'renamed' },
    ]);
    expect(status.unstaged).toEqual([
      { path: 'README.md', status: 'modified' },
      { path: 'solto.txt', status: 'untracked' },
    ]);
    expect(status.conflicted).toEqual([{ path: 'conflito.ts', status: 'conflicted' }]);
  });

  it('HEAD destacado não tem branch', () => {
    expect(parseStatus('# branch.head (detached)\0').branch).toBeNull();
  });
});

describe('parseNameStatus', () => {
  it('lê renomeações com caminho antigo e novo', () => {
    expect(parseNameStatus('M\0a.ts\0R090\0old.ts\0new.ts\0A\0b.ts\0')).toEqual([
      { path: 'a.ts', status: 'modified' },
      { path: 'new.ts', oldPath: 'old.ts', status: 'renamed' },
      { path: 'b.ts', status: 'added' },
    ]);
  });
});

describe('refs', () => {
  it('lê branches com upstream e ahead/behind, ignorando origin/HEAD', () => {
    const output = [
      'refs/heads/main\0aaa\0origin/main\0ahead 1, behind 3\0*',
      'refs/heads/velha\0bbb\0origin/velha\0gone\0 ',
      'refs/remotes/origin/HEAD\0aaa\0\0\0 ',
      'refs/remotes/origin/main\0ccc\0\0\0 ',
    ].join('\n');

    const branches = parseBranches(output);

    expect(branches).toHaveLength(3);
    expect(branches[0]).toMatchObject({ name: 'main', isCurrent: true, ahead: 1, behind: 3 });
    expect(branches[1].upstreamGone).toBe(true);
    expect(branches[2]).toMatchObject({ name: 'origin/main', isRemote: true, remote: 'origin' });
  });

  it('usa o commit apontado por tags anotadas', () => {
    expect(parseTags('v1\0tagobj\0commit1\nv2\0commit2\0')).toEqual([
      { name: 'v1', sha: 'commit1' },
      { name: 'v2', sha: 'commit2' },
    ]);
  });

  it('agrupa URLs de fetch e push por remoto', () => {
    expect(parseRemotes('origin\thttps://a/x.git (fetch)\norigin\tgit@a:x.git (push)\n')).toEqual([
      { name: 'origin', fetchUrl: 'https://a/x.git', pushUrl: 'git@a:x.git' },
    ]);
  });

  it('lê stashes com índice', () => {
    expect(parseStashes('stash@{1}\0abc\0On main: teste')).toEqual([
      { index: 1, sha: 'abc', message: 'On main: teste' },
    ]);
  });
});

describe('parseProgress', () => {
  it('pega a última porcentagem informada', () => {
    expect(
      parseProgress('remote: Counting objects:  10% (1/10)\rReceiving objects:  45% (9/20)\r'),
    ).toEqual({ label: 'Receiving objects', percent: 45 });
  });
});
