import { readFileSync, renameSync, writeFileSync } from 'node:fs';

/**
 * Serviço no cofre do sistema. A versão Rust usa o mesmo serviço, as mesmas contas e o mesmo
 * formato: trocar de versão não pede a senha de novo.
 */
export const KEYRING_SERVICE = 'capygit';

/** Cofre do sistema (Gerenciador de Credenciais do Windows, chaveiro do Linux, Keychain). */
export interface Keyring {
  get(account: string): string | null;
  set(account: string, value: string): void;
}

/** O `safeStorage` do Electron, onde as versões até a 0.17 guardavam o segredo. */
export interface LegacySecretBox {
  isEncryptionAvailable(): boolean;
  decryptString(encrypted: Buffer): string;
}

export interface SecretCredentials {
  readonly url: string;
  readonly user: string;
  readonly secret: string;
}

interface StoredConfig {
  url?: unknown;
  user?: unknown;
  temSegredo?: unknown;
  [legacy: string]: unknown;
}

/** O cofre do sistema pelo `@napi-rs/keyring`, carregado só quando usado (binário nativo). */
export function systemKeyring(): Keyring {
  const entry = (account: string) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Entry } = require('@napi-rs/keyring') as typeof import('@napi-rs/keyring');
    return new Entry(KEYRING_SERVICE, account);
  };
  return {
    get: (account) => entry(account).getPassword() ?? null,
    set: (account, value) => entry(account).setPassword(value),
  };
}

/**
 * Endereço e usuário num JSON na pasta comum às duas versões; o segredo só no cofre do sistema,
 * junto com o endereço e o usuário para os quais vale. Nunca volta para a interface e nunca vai
 * para outro servidor ou usuário.
 */
export class SecretConfig {
  /** Lido uma vez do cofre: a consulta ao Jenkins roda a cada 10 s. */
  private cache: SecretCredentials | null | undefined;

  constructor(
    private readonly file: string,
    private readonly account: string,
    private readonly keyring: Keyring,
    /** Campo do segredo cifrado no formato antigo e o cofre que o abre. */
    legacy?: { readonly field: string; readonly box: LegacySecretBox },
  ) {
    if (legacy) this.migrate(legacy.field, legacy.box);
  }

  view(): { url: string; user: string; hasSecret: boolean } {
    const stored = this.read();
    return {
      url: typeof stored.url === 'string' ? stored.url : '',
      user: typeof stored.user === 'string' ? stored.user : '',
      hasSecret: stored.temSegredo === true,
    };
  }

  /** Credenciais completas, ou `null` se falta algo. */
  credentials(): SecretCredentials | null {
    if (this.cache === undefined) this.cache = this.load();
    return this.cache;
  }

  save(credentials: SecretCredentials): void {
    try {
      this.keyring.set(this.account, JSON.stringify(credentials));
    } catch (error) {
      throw new Error(
        `O sistema não ofereceu um cofre de senhas para guardar com segurança (${String(error)})`,
        { cause: error },
      );
    }
    this.write({ url: credentials.url, user: credentials.user, temSegredo: true });
    this.cache = credentials;
  }

  private load(): SecretCredentials | null {
    const { url, user, hasSecret } = this.view();
    if (!url || !user || !hasSecret) return null;
    try {
      const stored: unknown = JSON.parse(this.keyring.get(this.account) ?? 'null');
      if (!stored || typeof stored !== 'object') return null;
      const { url: savedUrl, user: savedUser, secret } = stored as Record<string, unknown>;
      // O segredo só vale para o endereço e o usuário com que foi salvo.
      if (savedUrl !== url || savedUser !== user) return null;
      return typeof secret === 'string' && secret ? { url, user, secret } : null;
    } catch {
      return null;
    }
  }

  /** Leva o segredo do formato antigo (cifrado no próprio arquivo) para o cofre do sistema. */
  private migrate(field: string, box: LegacySecretBox): void {
    const stored = this.read();
    const encrypted = stored[field];
    if (typeof encrypted !== 'string') return;
    const url = typeof stored.url === 'string' ? stored.url : '';
    const user = typeof stored.user === 'string' ? stored.user : '';
    // Sem o cofre antigo agora, tenta de novo na próxima abertura em vez de perder o segredo.
    if (!box.isEncryptionAvailable()) return;
    let secret: string;
    try {
      secret = box.decryptString(Buffer.from(encrypted, 'base64'));
    } catch {
      secret = '';
    }
    if (url && user && secret) {
      try {
        this.save({ url, user, secret });
        return;
      } catch {
        // Sem cofre agora: fica como está e tenta de novo na próxima abertura.
        return;
      }
    }
    this.write({ url, user });
  }

  private read(): StoredConfig {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      return parsed && typeof parsed === 'object' ? (parsed as StoredConfig) : {};
    } catch {
      return {};
    }
  }

  private write(stored: StoredConfig): void {
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, JSON.stringify(stored, null, 2), { mode: 0o600 });
    renameSync(temporary, this.file);
  }
}
