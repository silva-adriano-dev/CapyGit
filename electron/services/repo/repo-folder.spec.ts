import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findRepositories } from './repo-folder';

describe('findRepositories', () => {
  let dir: string;

  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'capy-pasta-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('acha os repositórios das subpastas diretas, sem descer mais', () => {
    mkdirSync(join(dir, 'beta', '.git'), { recursive: true });
    mkdirSync(join(dir, 'Alfa', '.git'), { recursive: true });
    mkdirSync(join(dir, 'worktree'));
    writeFileSync(join(dir, 'worktree', '.git'), 'gitdir: /outro');
    mkdirSync(join(dir, 'sem-git'));
    mkdirSync(join(dir, 'grupo', 'fundo', '.git'), { recursive: true });
    mkdirSync(join(dir, '.oculta', '.git'), { recursive: true });
    expect(findRepositories(dir)).toEqual([
      join(dir, 'Alfa'),
      join(dir, 'beta'),
      join(dir, 'worktree'),
    ]);
  });

  it('inclui a própria pasta quando ela é um repositório', () => {
    mkdirSync(join(dir, '.git'));
    expect(findRepositories(dir)).toEqual([dir]);
  });
});
