import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SecretConfig, type Keyring, type LegacySecretBox } from './secret-config';

function memoryKeyring(): Keyring & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: (account) => values.get(account) ?? null,
    set: (account, value) => void values.set(account, value),
  };
}

const legacyBox: LegacySecretBox = {
  isEncryptionAvailable: () => true,
  decryptString: (data) => data.toString().replace(/^cifrado:/, ''),
};

const BASE = 'https://jenkins.empresa/';

describe('SecretConfig', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'capy-secret-'));
    file = join(dir, 'jenkins.json');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('guarda o segredo só no cofre, no mesmo formato da versão Rust', () => {
    const keyring = memoryKeyring();
    new SecretConfig(file, 'jenkins', keyring).save({ url: BASE, user: 'ana', secret: 'tok' });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      url: BASE,
      user: 'ana',
      temSegredo: true,
    });
    expect(JSON.parse(keyring.values.get('jenkins') ?? '')).toEqual({
      url: BASE,
      user: 'ana',
      secret: 'tok',
    });
    // Outra abertura (ou a versão Rust) lê o mesmo segredo.
    expect(new SecretConfig(file, 'jenkins', keyring).credentials()?.secret).toBe('tok');
  });

  it('não usa um segredo salvo para outro endereço', () => {
    const keyring = memoryKeyring();
    keyring.set('jenkins', JSON.stringify({ url: 'https://outro/', user: 'ana', secret: 'x' }));
    writeFileSync(file, JSON.stringify({ url: BASE, user: 'ana', temSegredo: true }));
    expect(new SecretConfig(file, 'jenkins', keyring).credentials()).toBeNull();
  });

  it('leva o token do formato antigo para o cofre e tira ele do arquivo', () => {
    const encrypted = Buffer.from('cifrado:tok').toString('base64');
    writeFileSync(file, JSON.stringify({ url: BASE, user: 'ana', token: encrypted }));
    const keyring = memoryKeyring();
    const config = new SecretConfig(file, 'jenkins', keyring, {
      field: 'token',
      box: legacyBox,
    });
    expect(config.credentials()?.secret).toBe('tok');
    expect(readFileSync(file, 'utf8')).not.toContain(encrypted);
  });

  it('sem o cofre antigo disponível, deixa o token antigo para a próxima abertura', () => {
    const encrypted = Buffer.from('cifrado:tok').toString('base64');
    writeFileSync(file, JSON.stringify({ url: BASE, user: 'ana', token: encrypted }));
    new SecretConfig(file, 'jenkins', memoryKeyring(), {
      field: 'token',
      box: { ...legacyBox, isEncryptionAvailable: () => false },
    });
    expect(readFileSync(file, 'utf8')).toContain(encrypted);
  });
});
