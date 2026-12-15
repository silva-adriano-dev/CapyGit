import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runGit } from './git-runner';
import * as git from './git-service';

let root: string;

async function sh(...args: string[]): Promise<string> {
  return runGit(root, args);
}

async function commitFile(name: string, content: string, message: string): Promise<void> {
  writeFileSync(join(root, name), content);
  await sh('add', name);
  await sh('commit', '-q', '-m', message);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'capygit-'));
  await sh('init', '-q', '-b', 'main');
  await sh('config', 'user.name', 'Teste');
  await sh('config', 'user.email', 'teste@capygit.dev');
  await sh('config', 'commit.gpgsign', 'false');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('git-service com repositório real', () => {
  it('repositório vazio: info sem HEAD e log vazio', async () => {
    const info = await git.readRepoInfo(root);

    expect(info).toMatchObject({ currentBranch: 'main', headSha: null, state: 'clean' });
    expect(await git.readLog(root, 0, 50)).toEqual([]);
  });

  it('lê histórico com merge, refs e detalhes do commit', async () => {
    await commitFile('a.txt', 'um\n', 'inicial');
    await git.createBranch(root, 'feature/x', undefined, true);
    await commitFile('b.txt', 'b\n', 'feature');
    await git.checkout(root, 'main', 'local');
    await commitFile('a.txt', 'um\ndois\n', 'main avança');
    await sh('merge', '--no-ff', '-q', '-m', 'merge feature', 'feature/x');
    await git.createTag(root, 'v1', (await sh('rev-parse', 'HEAD')).trim());

    const log = await git.readLog(root, 0, 50);

    expect(log.map((c) => c.subject)).toEqual([
      'merge feature',
      'main avança',
      'feature',
      'inicial',
    ]);
    expect(log[0].parents).toHaveLength(2);
    expect(log[0].refs).toEqual(
      expect.arrayContaining([
        { name: 'main', type: 'local', isHead: true },
        { name: 'v1', type: 'tag' },
      ]),
    );

    const detail = await git.readCommitDetail(root, log[1].sha);
    expect(detail.files).toEqual([{ path: 'a.txt', status: 'modified' }]);
    const diff = await git.readDiff(root, { kind: 'commit', sha: log[1].sha }, 'a.txt');
    expect(diff).toContain('+dois');

    const root0 = await git.readCommitDetail(root, log[3].sha);
    expect(root0.files).toEqual([{ path: 'a.txt', status: 'added' }]);

    const refs = await git.readRefs(root);
    expect(refs.branches.map((b) => b.name).sort()).toEqual(['feature/x', 'main']);
    expect(refs.tags).toEqual([{ name: 'v1', sha: log[0].sha }]);
  });

  it('stage, unstage, commit, amend e discard', async () => {
    await commitFile('a.txt', 'um\n', 'inicial');
    writeFileSync(join(root, 'a.txt'), 'alterado\n');
    writeFileSync(join(root, 'novo.txt'), 'novo\n');

    let status = await git.readStatus(root);
    expect(status.unstaged.map((f) => [f.path, f.status])).toEqual([
      ['a.txt', 'modified'],
      ['novo.txt', 'untracked'],
    ]);
    expect(
      await git.readDiff(root, { kind: 'working', staged: false, untracked: true }, 'novo.txt'),
    ).toContain('+novo');

    await git.stage(root, ['novo.txt']);
    status = await git.readStatus(root);
    expect(status.staged).toEqual([{ path: 'novo.txt', status: 'added' }]);

    await git.unstage(root, ['novo.txt']);
    expect((await git.readStatus(root)).staged).toEqual([]);

    await git.stage(root, ['novo.txt']);
    await git.commit(root, { summary: 'adiciona novo', description: 'detalhes' }, false);
    expect(await git.readLastCommitMessage(root)).toEqual({
      summary: 'adiciona novo',
      description: 'detalhes',
    });

    await git.commit(root, { summary: 'adiciona novo (corrigido)', description: '' }, true);
    const log = await git.readLog(root, 0, 10);
    expect(log.map((c) => c.subject)).toEqual(['adiciona novo (corrigido)', 'inicial']);

    await git.discard(root, ['a.txt'], []);
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('um\n');
  });

  it('unstage funciona antes do primeiro commit', async () => {
    writeFileSync(join(root, 'a.txt'), 'x');
    await git.stage(root, ['a.txt']);
    await git.unstage(root, ['a.txt']);

    expect((await git.readStatus(root)).unstaged).toEqual([{ path: 'a.txt', status: 'untracked' }]);
  });

  it('stash push, lista e pop', async () => {
    await commitFile('a.txt', 'um\n', 'inicial');
    writeFileSync(join(root, 'a.txt'), 'mudou\n');

    await git.stashPush(root, 'meu stash', true);
    expect((await git.readRefs(root)).stashes).toEqual([
      expect.objectContaining({ index: 0, message: 'On main: meu stash' }),
    ]);
    expect((await git.readStatus(root)).unstaged).toEqual([]);

    await git.stashCommand(root, 'pop', 0);
    expect((await git.readStatus(root)).unstaged).toHaveLength(1);
  });

  it('stash: apply mantém na lista, detalhes trazem os não rastreados e renomear mantém a ordem', async () => {
    await commitFile('a.txt', 'um\n', 'inicial');
    writeFileSync(join(root, 'a.txt'), 'mudou\n');
    writeFileSync(join(root, 'novo.txt'), 'novo\n');
    await git.stashPush(root, 'primeiro', true);
    writeFileSync(join(root, 'a.txt'), 'outra\n');
    await git.stashPush(root, 'segundo', true);

    const [segundo, primeiro] = (await git.readRefs(root)).stashes;
    expect((await git.readLog(root, 0, 50)).map((commit) => commit.subject)).toEqual(['inicial']);
    const detail = await git.readCommitDetail(root, primeiro.sha);
    expect(detail.files.map((file) => [file.path, file.status])).toEqual([
      ['a.txt', 'modified'],
      ['novo.txt', 'added'],
    ]);
    expect(await git.readDiff(root, { kind: 'commit', sha: primeiro.sha }, 'novo.txt')).toContain(
      '+novo',
    );
    expect(await git.readFileAt(root, { kind: 'commit', sha: primeiro.sha }, 'novo.txt')).toEqual({
      kind: 'text',
      content: 'novo\n',
    });

    await git.stashRename(root, 1, 'renomeado');
    expect((await git.readRefs(root)).stashes).toEqual([
      { index: 0, sha: segundo.sha, message: 'On main: segundo' },
      { index: 1, sha: primeiro.sha, message: 'On main: renomeado' },
    ]);

    await git.stashCommand(root, 'apply', 0);
    expect((await git.readRefs(root)).stashes).toHaveLength(2);
  });

  it('reset hard, revert e cherry-pick', async () => {
    await commitFile('a.txt', '1\n', 'c1');
    await commitFile('a.txt', '2\n', 'c2');
    const [c2, c1] = await git.readLog(root, 0, 10);

    await git.revert(root, c2.sha);
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('1\n');

    await git.reset(root, c1.sha, 'hard');
    expect((await git.readLog(root, 0, 10)).map((c) => c.subject)).toEqual(['c1']);

    await git.cherryPick(root, c2.sha);
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('2\n');
  });

  it('merge, rebase e mover branch', async () => {
    await commitFile('a.txt', '1\n', 'base');
    await git.createBranch(root, 'feature', undefined, true);
    await commitFile('b.txt', 'b\n', 'na feature');
    await git.checkout(root, 'main', 'local');
    await commitFile('c.txt', 'c\n', 'na main');

    await git.rebase(root, 'main', 'feature');
    let info = await git.readRepoInfo(root);
    expect(info.currentBranch).toBe('feature');
    expect((await git.readLog(root, 0, 10)).map((c) => c.subject)).toEqual([
      'na feature',
      'na main',
      'base',
    ]);

    await git.checkout(root, 'main', 'local');
    await git.merge(root, 'feature');
    expect(readFileSync(join(root, 'b.txt'), 'utf8')).toBe('b\n');
    // Daria fast-forward (feature está à frente da main), mas o commit de merge é criado.
    const [mergeCommit] = await git.readLog(root, 0, 1);
    expect(mergeCommit.subject).toBe("Merge branch 'feature'");
    expect(mergeCommit.parents).toHaveLength(2);

    await git.createBranch(root, 'antiga', undefined, false);
    await git.moveBranch(root, 'antiga', 'feature');
    info = await git.readRepoInfo(root);
    expect(await sh('rev-parse', 'antiga')).toBe(await sh('rev-parse', 'feature'));
    expect(info.currentBranch).toBe('main');
  });

  it('merge com conflito pode ser concluído ou abortado', async () => {
    await commitFile('a.txt', 'base\n', 'base');
    await git.createBranch(root, 'outra', undefined, true);
    await commitFile('a.txt', 'outra\n', 'muda na outra');
    await git.checkout(root, 'main', 'local');
    await commitFile('a.txt', 'main\n', 'muda na main');

    await expect(git.merge(root, 'outra')).rejects.toThrow();
    expect((await git.readRepoInfo(root)).state).toBe('merging');
    await git.abortOperation(root);
    expect((await git.readRepoInfo(root)).state).toBe('clean');
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('main\n');

    await expect(git.merge(root, 'outra')).rejects.toThrow();
    writeFileSync(join(root, 'a.txt'), 'resolvido\n');
    await sh('add', 'a.txt');
    await git.continueOperation(root);
    expect((await git.readRepoInfo(root)).state).toBe('clean');
    expect((await git.readLog(root, 0, 1))[0].subject).toMatch(/Merge branch 'outra'/);
  });

  it('conflito de arquivo apagado de um lado: informa e resolve com uma versão', async () => {
    await commitFile('a.txt', 'base\n', 'base');
    await git.createBranch(root, 'apaga', undefined, true);
    await sh('rm', '-q', 'a.txt');
    await sh('commit', '-q', '-m', 'apaga a.txt');
    await git.checkout(root, 'main', 'local');
    await commitFile('a.txt', 'mudou\n', 'muda a.txt');

    await expect(git.merge(root, 'apaga')).rejects.toThrow();
    expect(await git.conflictInfo(root, 'a.txt')).toEqual({
      oursExists: true,
      theirsExists: false,
      theirsName: 'apaga',
    });

    await git.resolveWithSide(root, 'a.txt', 'ours');
    expect((await git.readStatus(root)).conflicted).toHaveLength(0);
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('mudou\n');
  });

  it('nomes de branch inválidos são recusados pelo próprio Git', async () => {
    await commitFile('a.txt', '1\n', 'c1');

    await expect(git.createBranch(root, 'nome com espaço', undefined, false)).rejects.toThrow();
  });

  it('push sem remote explica o problema', async () => {
    await commitFile('a.txt', '1\n', 'c1');

    await expect(git.push(root, () => undefined)).rejects.toThrow('nenhum remote');
  });

  it('deriva o nome da pasta a partir da URL do clone', () => {
    expect(git.repositoryNameFromUrl('https://github.com/dono/projeto.git')).toBe('projeto');
    expect(git.repositoryNameFromUrl('git@gitlab.com:grupo/sub/app.git')).toBe('app');
  });

  it('lê o arquivo no commit, no index e na working tree', async () => {
    await commitFile('a.txt', 'v1\n', 'inicial');
    const first = (await sh('rev-parse', 'HEAD')).trim();
    writeFileSync(join(root, 'a.txt'), 'v2\n');
    await sh('add', 'a.txt');
    writeFileSync(join(root, 'a.txt'), 'v3\n');

    expect(await git.readFileAt(root, { kind: 'commit', sha: first }, 'a.txt')).toEqual({
      kind: 'text',
      content: 'v1\n',
    });
    const index = { kind: 'working', staged: true, untracked: false } as const;
    expect(await git.readFileAt(root, index, 'a.txt')).toEqual({ kind: 'text', content: 'v2\n' });
    const working = { kind: 'working', staged: false, untracked: false } as const;
    expect(await git.readFileAt(root, working, 'a.txt')).toEqual({ kind: 'text', content: 'v3\n' });
    expect(await git.readFileAt(root, { kind: 'commit', sha: first }, 'nao-existe.txt')).toEqual({
      kind: 'missing',
    });
  });

  it('reconhece arquivo binário', async () => {
    writeFileSync(join(root, 'img.bin'), Buffer.from([0x89, 0x50, 0x00, 0x01]));
    await sh('add', 'img.bin');
    await sh('commit', '-q', '-m', 'binário');
    const head = (await sh('rev-parse', 'HEAD')).trim();

    expect(await git.readFileAt(root, { kind: 'commit', sha: head }, 'img.bin')).toEqual({
      kind: 'binary',
    });
  });
});
