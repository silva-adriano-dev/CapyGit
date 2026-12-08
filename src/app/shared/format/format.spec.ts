import { initials, relativeDate, splitPath } from './format';

describe('format', () => {
  it('datas relativas em português', () => {
    const now = Date.UTC(2026, 0, 10, 12);
    expect(relativeDate(now / 1000 - 3 * 24 * 3600, now)).toBe('há 3 dias');
    expect(relativeDate(now / 1000 - 10, now)).toBe('agora');
  });

  it('iniciais do autor', () => {
    expect(initials('Ana Maria Souza')).toBe('AS');
    expect(initials('bot')).toBe('B');
  });

  it('separa nome e pasta do arquivo', () => {
    expect(splitPath('src/app/main.ts')).toEqual({ name: 'main.ts', dir: 'src/app' });
    expect(splitPath('README.md')).toEqual({ name: 'README.md', dir: '' });
  });
});
