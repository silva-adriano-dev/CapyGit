import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveRequestPath } from './request-path';

const ROOT = join('/', 'app', 'browser');

describe('resolveRequestPath', () => {
  it('serve arquivos do build', () => {
    expect(resolveRequestPath(ROOT, '/main-ABC.js')).toBe(join(ROOT, 'main-ABC.js'));
  });

  it('cai no index.html para rotas sem extensão', () => {
    expect(resolveRequestPath(ROOT, '/')).toBe(join(ROOT, 'index.html'));
    expect(resolveRequestPath(ROOT, '/repo/graph')).toBe(join(ROOT, 'index.html'));
  });

  it('recusa caminhos que tentam sair da pasta do build', () => {
    expect(resolveRequestPath(ROOT, '/../../etc/passwd.txt')).toBeNull();
    expect(resolveRequestPath(ROOT, '/%2e%2e/%2e%2e/segredo.json')).toBeNull();
  });
});
