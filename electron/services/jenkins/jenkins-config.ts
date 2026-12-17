import type { JenkinsConfigInput, JenkinsConfigView } from '../../../shared/types';
import { SecretConfig, type Keyring, type LegacySecretBox } from '../credentials/secret-config';

export interface JenkinsCredentials {
  readonly url: string;
  readonly user: string;
  readonly token: string;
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

/** Endereço e usuário do Jenkins num JSON na pasta comum; o API token no cofre do sistema. */
export class JenkinsConfigStore {
  private readonly store: SecretConfig;

  constructor(file: string, keyring: Keyring, legacy?: LegacySecretBox) {
    this.store = new SecretConfig(
      file,
      'jenkins',
      keyring,
      legacy && { field: 'token', box: legacy },
    );
  }

  view(): JenkinsConfigView {
    const { url, user, hasSecret } = this.store.view();
    return { url, user, hasToken: hasSecret };
  }

  /** Credenciais completas, ou `null` se falta algo. */
  credentials(): JenkinsCredentials | null {
    const saved = this.store.credentials();
    return saved && { url: saved.url, user: saved.user, token: saved.secret };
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
    this.store.save({ url, user, secret: token });
    return this.view();
  }
}
