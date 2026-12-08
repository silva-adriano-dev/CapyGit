import { describe, expect, it } from 'vitest';
import { cloneUrl, refName, relativePath, sha } from './validate';

describe('validate', () => {
  it('recusa nomes de ref que o Git leria como opção', () => {
    expect(() => refName('--force')).toThrow();
    expect(() => refName('a..b')).toThrow();
    expect(refName('feature/login')).toBe('feature/login');
  });

  it('recusa caminhos fora do repositório', () => {
    expect(() => relativePath('../segredo')).toThrow();
    expect(() => relativePath('/etc/passwd')).toThrow();
    expect(relativePath('src/app.ts')).toBe('src/app.ts');
  });

  it('aceita só hashes hexadecimais', () => {
    expect(() => sha('HEAD; rm -rf')).toThrow();
    expect(sha('a1b2c3d')).toBe('a1b2c3d');
  });

  it('aceita URLs HTTPS e SSH de clone', () => {
    expect(cloneUrl('https://github.com/a/b.git')).toBe('https://github.com/a/b.git');
    expect(cloneUrl('git@gitlab.com:a/b.git')).toBe('git@gitlab.com:a/b.git');
    expect(() => cloneUrl('--upload-pack=touch /tmp/x')).toThrow();
    expect(() => cloneUrl('file:///etc')).toThrow();
  });
});
