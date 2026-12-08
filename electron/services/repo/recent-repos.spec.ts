import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RecentRepos } from './recent-repos';

const dir = mkdtempSync(join(tmpdir(), 'capygit-recent-'));
afterEach(() => rmSync(join(dir, 'recent.json'), { force: true }));

describe('RecentRepos', () => {
  it('coloca o último aberto no topo, sem duplicar', () => {
    const recent = new RecentRepos(join(dir, 'recent.json'));
    recent.touch('/a/um');
    recent.touch('/a/dois');

    expect(recent.touch('/a/um').map((repo) => repo.name)).toEqual(['um', 'dois']);
  });

  it('esquece um repositório e tolera arquivo corrompido', () => {
    const file = join(dir, 'recent.json');
    writeFileSync(file, '{quebrado');
    const recent = new RecentRepos(file);

    expect(recent.list()).toEqual([]);
    recent.touch('/a/um');
    expect(recent.forget('/a/um')).toEqual([]);
  });
});
