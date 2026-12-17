import { describe, expect, it, vi } from 'vitest';
import { AppVariants, type VariantSystem } from './app-variant';

function fakeSystem(files: Record<string, string> = {}, env: NodeJS.ProcessEnv = {}) {
  const launched: { path: string; env: NodeJS.ProcessEnv }[] = [];
  const system: VariantSystem = {
    platform: 'linux',
    configDir: '/home/ana/.config',
    localAppData: null,
    ownPath: '/opt/CapyGit/capygit',
    env,
    exists: (path) => path in files,
    readText: (path) => files[path] ?? null,
    writeText: vi.fn((path: string, text: string) => {
      files[path] = text;
    }),
    launch: (path, childEnv) => launched.push({ path, env: childEnv }),
  };
  return { system, files, launched };
}

const FILE = '/home/ana/.config/capygit-versao.json';
const RUST = '/usr/bin/capygit-rust';

describe('AppVariants', () => {
  it('grava onde está e, sem a versão Rust, não oferece troca', () => {
    const { system, files } = fakeSystem();
    const variants = new AppVariants(system);

    variants.recordSelf();

    expect(JSON.parse(files[FILE]).caminhos).toEqual({ electron: '/opt/CapyGit/capygit' });
    expect(variants.alternate()).toBeNull();
    expect(variants.needsChoice()).toBe(false);
  });

  it('com as duas instaladas e sem escolha, pergunta; trocar abre a Rust e a deixa padrão', () => {
    const { system, files, launched } = fakeSystem({ [RUST]: '' });
    const variants = new AppVariants(system);

    expect(variants.needsChoice()).toBe(true);
    expect(variants.alternate()).toEqual({ variant: 'rust', name: 'CapyGit Rust' });
    variants.switchToOther();

    expect(launched).toEqual([{ path: RUST, env: { CAPYGIT_TROCA: '1' } }]);
    expect(JSON.parse(files[FILE]).padrao).toBe('rust');
    expect(variants.needsChoice()).toBe(false);
  });

  it('abre a padrão ao iniciar, mas nunca de novo no processo aberto por uma troca', () => {
    const padraoRust = JSON.stringify({
      padrao: 'rust',
      caminhos: { rust: '/apps/Rust.AppImage' },
    });
    const files = { [FILE]: padraoRust, '/apps/Rust.AppImage': '' };

    const first = fakeSystem({ ...files });
    expect(new AppVariants(first.system).redirectOnStart()).toBe(true);
    expect(first.launched[0].path).toBe('/apps/Rust.AppImage');

    const switched = fakeSystem({ ...files }, { CAPYGIT_TROCA: '1' });
    expect(new AppVariants(switched.system).redirectOnStart()).toBe(false);
    expect(switched.system.env['CAPYGIT_TROCA']).toBeUndefined();
  });

  it('padrão Rust desinstalada: abre esta mesmo', () => {
    const { system, launched } = fakeSystem({ [FILE]: JSON.stringify({ padrao: 'rust' }) });
    expect(new AppVariants(system).redirectOnStart()).toBe(false);
    expect(launched).toEqual([]);
  });

  it('fora do app empacotado nada disso vale', () => {
    const { system } = fakeSystem({ [RUST]: '', [FILE]: JSON.stringify({ padrao: 'rust' }) });
    const variants = new AppVariants({ ...system, ownPath: null });
    expect(variants.redirectOnStart()).toBe(false);
    expect(variants.alternate()).toBeNull();
  });
});
