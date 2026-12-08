import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readWorkingFile, writeWorkingFile } from './working-files';

let root: string;
let outside: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'capygit-wt-'));
  outside = mkdtempSync(join(tmpdir(), 'capygit-fora-'));
  mkdirSync(join(root, '.git'));
  writeFileSync(join(root, '.git', 'config'), '[core]\n');
  writeFileSync(join(root, 'app.ts'), 'antes\n');
  writeFileSync(join(outside, 'segredo.txt'), 'não pode\n');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

describe('arquivos da working tree', () => {
  it('lê e grava um arquivo existente', async () => {
    await writeWorkingFile(root, 'app.ts', 'depois\n');

    expect(readFileSync(join(root, 'app.ts'), 'utf8')).toBe('depois\n');
    expect(await readWorkingFile(root, 'app.ts')).toEqual({ kind: 'text', content: 'depois\n' });
  });

  it('arquivo apagado aparece como ausente e não é recriado pelo editor', async () => {
    expect(await readWorkingFile(root, 'sumiu.ts')).toEqual({ kind: 'missing' });
    await expect(writeWorkingFile(root, 'sumiu.ts', 'x')).rejects.toThrow('não encontrado');
  });

  it('nunca escreve fora do repositório nem dentro de .git', async () => {
    symlinkSync(join(outside, 'segredo.txt'), join(root, 'atalho.txt'));

    await expect(writeWorkingFile(root, '../fora.txt', 'x')).rejects.toThrow('fora');
    await expect(writeWorkingFile(root, 'atalho.txt', 'x')).rejects.toThrow('fora');
    await expect(writeWorkingFile(root, '.git/config', 'x')).rejects.toThrow('fora');
    expect(readFileSync(join(outside, 'segredo.txt'), 'utf8')).toBe('não pode\n');
  });
});
