import { describe, expect, it } from 'vitest';
import { compareVersions, parseGitVersion } from './git-version';

describe('parseGitVersion', () => {
  it('lê a versão no Linux/macOS', () => {
    expect(parseGitVersion('git version 2.43.0\n')).toEqual({ version: '2.43.0', supported: true });
  });

  it('lê a versão do Git for Windows', () => {
    expect(parseGitVersion('git version 2.45.1.windows.1')?.version).toBe('2.45.1');
  });

  it('marca versões abaixo da 2.30 como não suportadas', () => {
    expect(parseGitVersion('git version 2.25.1')).toEqual({ version: '2.25.1', supported: false });
  });

  it('devolve null para saídas desconhecidas', () => {
    expect(parseGitVersion('command not found')).toBeNull();
  });
});

describe('compareVersions', () => {
  it('compara numericamente, não como texto', () => {
    expect(compareVersions('2.10.0', '2.9.9')).toBe(1);
    expect(compareVersions('2.30.0', '2.30.0')).toBe(0);
    expect(compareVersions('2.30', '2.30.1')).toBe(-1);
  });
});
