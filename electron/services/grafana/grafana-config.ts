import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { GrafanaConfigInput, GrafanaConfigView } from '../../../shared/types';
import { normalizeBaseUrl, type SecretBox } from '../jenkins/jenkins-config';

export interface GrafanaCredentials {
  readonly url: string;
  readonly user: string;
  readonly password: string;
}

interface StoredConfig {
  url?: unknown;
  user?: unknown;
  /** Senha cifrada pelo cofre do sistema, em base64. */
  password?: unknown;
}

/** Endereço, usuário e senha do Grafana, num JSON na pasta de dados do app. */
export class GrafanaConfigStore {
  constructor(
    private readonly file: string,
    private readonly secrets: SecretBox,
  ) {}

  view(): GrafanaConfigView {
    const stored = this.read();
    return {
      url: typeof stored.url === 'string' ? stored.url : '',
      user: typeof stored.user === 'string' ? stored.user : '',
      hasPassword: typeof stored.password === 'string' && stored.password !== '',
    };
  }

  /** Credenciais completas, ou `null` se falta algo. */
  credentials(): GrafanaCredentials | null {
    const stored = this.read();
    if (typeof stored.url !== 'string' || typeof stored.user !== 'string') return null;
    if (typeof stored.password !== 'string' || !stored.password) return null;
    try {
      const password = this.secrets.decryptString(Buffer.from(stored.password, 'base64'));
      return stored.url && stored.user && password
        ? { url: stored.url, user: stored.user, password }
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Junta o formulário com o que já está salvo: sem senha nova, vale a anterior, mas só para o
   * mesmo endereço e usuário (a senha nunca vai para outro servidor).
   */
  resolve(input: GrafanaConfigInput): GrafanaCredentials {
    const url = normalizeBaseUrl(input.url);
    const user = input.user.trim();
    const saved = this.credentials();
    const reusable = saved && saved.url === url && saved.user === user ? saved.password : '';
    const password = input.password || reusable;
    if (!user) throw new Error('Informe o usuário do Grafana');
    if (!password) throw new Error('Informe a senha do Grafana');
    return { url, user, password };
  }

  save(input: GrafanaConfigInput): GrafanaConfigView {
    const { url, user, password } = this.resolve(input);
    if (!this.secrets.isEncryptionAvailable()) {
      throw new Error(
        'O sistema não oferece um cofre de senhas para guardar a senha com segurança',
      );
    }
    const stored: StoredConfig = {
      url,
      user,
      password: this.secrets.encryptString(password).toString('base64'),
    };
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, JSON.stringify(stored, null, 2), { mode: 0o600 });
    renameSync(temporary, this.file);
    return this.view();
  }

  private read(): StoredConfig {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      return parsed && typeof parsed === 'object' ? (parsed as StoredConfig) : {};
    } catch {
      return {};
    }
  }
}
