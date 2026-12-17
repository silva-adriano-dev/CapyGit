import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PreferencesFile } from './preferences';

describe('PreferencesFile', () => {
  let dir: string;

  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'capy-prefs-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('grava, lê e apaga preferências da interface', () => {
    const prefs = new PreferencesFile(join(dir, 'preferencias.json'));
    expect(prefs.load()).toBeNull();
    prefs.set('capygit.theme', 'dark');
    prefs.set('capygit.abas', '[]');
    prefs.set('capygit.abas', null);
    expect(prefs.load()).toEqual({ 'capygit.theme': 'dark' });
    expect(() => prefs.set('outra', 'x')).toThrow('inválida');
  });
});
