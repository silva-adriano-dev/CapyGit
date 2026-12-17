import type { GrafanaConfigInput, GrafanaConfigView } from '../../../shared/types';
import { SecretConfig, type Keyring, type LegacySecretBox } from '../credentials/secret-config';
import { normalizeBaseUrl } from '../jenkins/jenkins-config';

export interface GrafanaCredentials {
  readonly url: string;
  readonly user: string;
  readonly password: string;
}

/** Endereço e usuário do Grafana num JSON na pasta comum; a senha no cofre do sistema. */
export class GrafanaConfigStore {
  private readonly store: SecretConfig;

  constructor(file: string, keyring: Keyring, legacy?: LegacySecretBox) {
    this.store = new SecretConfig(
      file,
      'grafana',
      keyring,
      legacy && { field: 'password', box: legacy },
    );
  }

  view(): GrafanaConfigView {
    const { url, user, hasSecret } = this.store.view();
    return { url, user, hasPassword: hasSecret };
  }

  /** Credenciais completas, ou `null` se falta algo. */
  credentials(): GrafanaCredentials | null {
    const saved = this.store.credentials();
    return saved && { url: saved.url, user: saved.user, password: saved.secret };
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
    this.store.save({ url, user, secret: password });
    return this.view();
  }
}
