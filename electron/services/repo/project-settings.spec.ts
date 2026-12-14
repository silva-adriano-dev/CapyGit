import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runGit } from '../git/git-runner';
import {
  dontAskPushTo,
  readJenkinsIgnored,
  readJenkinsJobs,
  readProjectSettings,
  writeJenkinsIgnored,
  writeJenkinsJobs,
} from './project-settings';

let root: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'capygit-settings-'));
  await runGit(root, ['init', '-q']);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('configurações do projeto em .git/capygit.json', () => {
  it('sem arquivo usa o padrão; "não perguntar" grava e preserva o que já existia', async () => {
    expect(await readProjectSettings(root)).toEqual({
      confirmPushTo: ['develop', 'develop-teste', 'master'],
      dontAskPushTo: [],
    });

    const file = join(root, '.git', 'capygit.json');
    writeFileSync(file, JSON.stringify({ outra: 1, push: { confirmarBranches: ['release'] } }));
    await dontAskPushTo(root, 'release');
    await dontAskPushTo(root, 'release');

    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      outra: 1,
      push: { confirmarBranches: ['release'], naoPerguntar: ['release'] },
    });
    expect(await runGit(root, ['status', '--porcelain'])).toBe('');
  });

  it('arquivo corrompido volta ao padrão', async () => {
    writeFileSync(join(root, '.git', 'capygit.json'), '{quebrado');
    expect((await readProjectSettings(root)).confirmPushTo).toContain('master');
  });

  it('guarda os jobs do Jenkins sem repetir e sem apagar o resto', async () => {
    const file = join(root, '.git', 'capygit.json');
    await dontAskPushTo(root, 'develop');
    await writeJenkinsJobs(root, [
      { job: 'loja/api', branch: 'develop', origin: 'automatic', visible: true },
      { job: 'loja/deploy', branch: 'master', origin: 'manual', visible: false },
    ]);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    expect(saved.push.naoPerguntar).toEqual(['develop']);
    expect(saved.jenkins.jobs).toEqual([
      { job: 'loja/api', branch: 'develop', origem: 'automatico' },
      { job: 'loja/deploy', branch: 'master', origem: 'manual', exibir: false },
    ]);

    saved.jenkins.jobs.push({ job: 'loja/api', branch: 'master', origem: 'manual' });
    writeFileSync(file, JSON.stringify(saved));
    expect((await readJenkinsJobs(root)).map((job) => job.visible)).toEqual([true, false]);
    expect((await readJenkinsJobs(root)).map((job) => job.job)).toEqual([
      'loja/api',
      'loja/deploy',
    ]);
  });

  it('guarda os jobs ignorados sem mexer na lista de jobs', async () => {
    await writeJenkinsJobs(root, [
      { job: 'loja/api', branch: 'develop', origin: 'automatic', visible: true },
    ]);
    await writeJenkinsIgnored(root, ['loja/velho', 'loja/velho']);
    expect(await readJenkinsIgnored(root)).toEqual(['loja/velho']);
    expect((await readJenkinsJobs(root)).map((job) => job.job)).toEqual(['loja/api']);

    await writeJenkinsIgnored(root, []);
    const saved = JSON.parse(readFileSync(join(root, '.git', 'capygit.json'), 'utf8'));
    expect(saved.jenkins).not.toHaveProperty('ignorados');
  });
});
