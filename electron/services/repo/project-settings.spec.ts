import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runGit } from '../git/git-runner';
import { dontAskPushTo, readProjectSettings } from './project-settings';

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
});
