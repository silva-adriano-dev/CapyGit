import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { branchStatus, pullBranch, pushBranch, pushTag, renameBranch } from './branch-sync';
import { createTag } from './git-service';
import { runGit } from './git-runner';

let dir: string;
let local: string;
let other: string;
const noop = () => undefined;

async function setupRepo(path: string): Promise<void> {
  await runGit(path, ['config', 'user.name', 'Teste']);
  await runGit(path, ['config', 'user.email', 't@capygit.dev']);
  await runGit(path, ['config', 'commit.gpgsign', 'false']);
}

async function commit(repo: string, file: string, content: string, message: string) {
  writeFileSync(join(repo, file), content);
  await runGit(repo, ['add', file]);
  await runGit(repo, ['commit', '-q', '-m', message]);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'capygit-sync-'));
  const remote = join(dir, 'remoto.git');
  local = join(dir, 'local');
  other = join(dir, 'colega');
  await runGit(dir, ['init', '-q', '--bare', '-b', 'main', remote]);
  await runGit(dir, ['clone', '-q', remote, local]);
  await setupRepo(local);
  await commit(local, 'a.txt', 'base\n', 'base');
  await runGit(local, ['push', '-q', '-u', 'origin', 'main']);
  await runGit(local, ['branch', '-q', 'feature']);
  await runGit(local, ['push', '-q', '-u', 'origin', 'feature']);
  await runGit(dir, ['clone', '-q', remote, other]);
  await setupRepo(other);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('branch-sync com remoto de verdade', () => {
  it('renomeia local e no remoto; só local mantém o remoto antigo', async () => {
    await renameBranch(local, 'feature', 'feature-nova', true, noop);
    const heads = await runGit(local, ['ls-remote', '--heads', 'origin']);
    expect(heads).toContain('refs/heads/feature-nova');
    expect(heads).not.toContain('refs/heads/feature\n');
    expect(
      (await runGit(local, ['rev-parse', '--abbrev-ref', 'feature-nova@{upstream}'])).trim(),
    ).toBe('origin/feature-nova');

    await renameBranch(local, 'main', 'principal', false, noop);
    expect(await runGit(local, ['symbolic-ref', '--short', 'HEAD'])).toBe('principal\n');
    expect(await runGit(local, ['ls-remote', '--heads', 'origin'])).toContain('refs/heads/main');
  });

  it('renomeia feature para feature/nova no remoto (nomes aninhados)', async () => {
    await renameBranch(local, 'feature', 'feature/nova', true, noop);
    const heads = await runGit(local, ['ls-remote', '--heads', 'origin']);
    expect(heads).toContain('refs/heads/feature/nova');
    expect(heads).not.toMatch(/refs\/heads\/feature$/m);
    expect(
      (await runGit(local, ['rev-parse', '--abbrev-ref', 'feature/nova@{upstream}'])).trim(),
    ).toBe('origin/feature/nova');
  });

  it('renomear no remoto não apaga a branch antiga se alguém enviou commits nela', async () => {
    await runGit(other, ['checkout', '-q', 'feature']);
    await commit(other, 'b.txt', 'b\n', 'do colega');
    await runGit(other, ['push', '-q']);
    await expect(renameBranch(local, 'feature', 'outra', true, noop)).rejects.toThrow(
      /não foi apagada/,
    );
    expect(await runGit(local, ['ls-remote', '--heads', 'origin'])).toContain('refs/heads/feature');
  });

  it('tag anotada criada na branch e enviada ao remoto; não sobrescreve tag de outro', async () => {
    const sha = (await runGit(local, ['rev-parse', 'feature'])).trim();
    await createTag(local, 'v1.0.0', sha, 'Primeira versão');
    expect((await runGit(local, ['cat-file', '-t', 'v1.0.0'])).trim()).toBe('tag');
    expect((await runGit(local, ['tag', '-l', '--format=%(contents)', 'v1.0.0'])).trim()).toBe(
      'Primeira versão',
    );

    await pushTag(local, 'v1.0.0', noop);
    const remote = await runGit(local, ['ls-remote', '--tags', 'origin', 'v1.0.0^{}']);
    expect(remote.split('\t')[0]).toBe(sha);

    // o colega já publicou outra tag com o mesmo nome: o push recusa em vez de sobrescrever
    await commit(other, 'b.txt', 'b\n', 'colega');
    await runGit(other, ['tag', 'v2']);
    await runGit(other, ['push', '-q', 'origin', 'v2']);
    await createTag(local, 'v2', sha);
    await expect(pushTag(local, 'v2', noop)).rejects.toThrow();
  });

  it('pull de branch fora de uso: avança sem checkout', async () => {
    await runGit(other, ['checkout', '-q', 'feature']);
    await commit(other, 'b.txt', 'b\n', 'do colega');
    await runGit(other, ['push', '-q']);

    const status = await branchStatus(local, 'feature', noop);
    expect(status).toMatchObject({ isCurrent: false, ahead: 0, behind: 1, conflicts: false });

    await pullBranch(local, 'feature');
    expect((await branchStatus(local, 'feature')).behind).toBe(0);
    expect(await runGit(local, ['symbolic-ref', '--short', 'HEAD'])).toBe('main\n');
  });

  it('divergiu sem conflito: merge sem checkout; com conflito: recusa e informa os arquivos', async () => {
    await commit(other, 'b.txt', 'colega\n', 'colega em b');
    await runGit(other, ['push', '-q']);

    // main diverge do remoto sem conflito (arquivos diferentes)
    await commit(local, 'c.txt', 'eu\n', 'eu em c na main');
    const clean = await branchStatus(local, 'main', noop);
    expect(clean).toMatchObject({ isCurrent: true, ahead: 1, behind: 1, conflicts: false });
    await pullBranch(local, 'main');
    expect(readFileSync(join(local, 'b.txt'), 'utf8')).toBe('colega\n');

    // agora um conflito em a.txt
    await commit(other, 'a.txt', 'do colega\n', 'colega em a');
    await runGit(other, ['push', '-q']);
    await commit(local, 'a.txt', 'meu\n', 'eu em a');
    const conflict = await branchStatus(local, 'main', noop);
    expect(conflict).toMatchObject({ conflicts: true, conflictedFiles: ['a.txt'] });
    await expect(pullBranch(local, 'main')).rejects.toThrow('daria conflito');
    expect(readFileSync(join(local, 'a.txt'), 'utf8')).toBe('meu\n');
  });

  it('push: cria upstream na primeira vez e força com lease quando pedido', async () => {
    await runGit(local, ['branch', '-q', 'nova']);
    expect(await branchStatus(local, 'nova', noop)).toMatchObject({
      upstream: null,
      upstreamConfigured: false,
    });
    await pushBranch(local, 'nova', false, noop);
    expect(await branchStatus(local, 'nova', noop)).toMatchObject({
      upstream: 'origin/nova',
      upstreamConfigured: true,
      ahead: 0,
    });

    await commit(other, 'a.txt', 'colega\n', 'colega');
    await runGit(other, ['push', '-q']);
    await commit(local, 'a.txt', 'eu\n', 'eu');
    await runGit(local, ['fetch', '-q']);
    expect((await branchStatus(local, 'main')).remoteCommits).toEqual([
      { sha: expect.any(String), subject: 'colega', author: 'Teste' },
    ]);
    await expect(pushBranch(local, 'main', false, noop)).rejects.toThrow();
    await pushBranch(local, 'main', true, noop);
    expect((await branchStatus(local, 'main', noop)).behind).toBe(0);
  });
});
