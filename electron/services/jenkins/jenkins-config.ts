import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { JenkinsConfigInput, JenkinsConfigView } from '../../../shared/types';

/** Cofre do sistema (o `safeStorage` do Electron), injetado para os testes. */
export interface SecretBox {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface JenkinsCredentials {
  readonly url: string;
  readonly user: string;
  readonly token: string;
}

interface StoredConfig {
  url?: unknown;
  user?: unknown;
  /** Token cifrado pelo cofre do sistema, em base64. */
  token?: unknown;
}

/** `https://jenkins.empresa/` sem espaços e sempre com a barra no fim. */
export function normalizeBaseUrl(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Use um endereço http:// ou https://');
  }
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/*$/, '/');
}

/** Endereço, usuário e API token do Jenkins, num JSON na pasta de dados do app. */
export class JenkinsConfigStore {
  constructor(
    private readonly file: string,
    private readonly secrets: SecretBox,
  ) {}

  view(): JenkinsConfigView {
    const stored = this.read();
    return {
      url: typeof stored.url === 'string' ? stored.url : '',
      user: typeof stored.user === 'string' ? stored.user : '',
      hasToken: typeof stored.token === 'string' && stored.token !== '',
    };
  }

  /** Credenciais completas, ou `null` se falta algo. */
  credentials(): JenkinsCredentials | null {
    const stored = this.read();
    if (typeof stored.url !== 'string' || typeof stored.user !== 'string') return null;
    if (typeof stored.token !== 'string' || !stored.token) return null;
    try {
      const token = this.secrets.decryptString(Buffer.from(stored.token, 'base64'));
      return stored.url && stored.user && token
        ? { url: stored.url, user: stored.user, token }
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Junta o formulário com o que já está salvo: sem token novo, vale o anterior, mas só para o
   * mesmo endereço e usuário (o token nunca vai para outro servidor).
   */
  resolve(input: JenkinsConfigInput): JenkinsCredentials {
    const url = normalizeBaseUrl(input.url);
    const user = input.user.trim();
    const saved = this.credentials();
    const reusable = saved && saved.url === url && saved.user === user ? saved.token : '';
    const token = input.token?.trim() || reusable;
    if (!user) throw new Error('Informe o usuário do Jenkins');
    if (!token) throw new Error('Informe o API token do Jenkins');
    return { url, user, token };
  }

  save(input: JenkinsConfigInput): JenkinsConfigView {
    const { url, user, token } = this.resolve(input);
    if (!this.secrets.isEncryptionAvailable()) {
      throw new Error(
        'O sistema não oferece um cofre de senhas para guardar o token com segurança',
      );
    }
    const stored: StoredConfig = {
      url,
      user,
      token: this.secrets.encryptString(token).toString('base64'),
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
