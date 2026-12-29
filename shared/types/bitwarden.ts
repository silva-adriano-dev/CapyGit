/** De onde vem a senha do Jenkins ou do Grafana: o cofre do sistema ou um item do Bitwarden. */
export type SecretSource = 'keyring' | 'bitwarden';

/** O item do Bitwarden vinculado (nunca a senha). */
export interface BitwardenItemRef {
  readonly id: string;
  readonly name: string;
}

export interface BitwardenStatus {
  /** A ferramenta de linha de comando do Bitwarden (`bw`) está instalada. */
  readonly installed: boolean;
  /** `unauthenticated`: falta `bw login` no terminal; `locked`: falta a senha mestra. */
  readonly state: 'unauthenticated' | 'locked' | 'unlocked';
}

/** Um login do cofre, como aparece na busca: sem a senha. */
export interface BitwardenItem {
  readonly id: string;
  readonly name: string;
  readonly user: string;
  readonly uris: readonly string[];
  /** Algum endereço do item é do mesmo servidor sendo configurado. */
  readonly suggested: boolean;
}

/** O que os formulários do Jenkins e do Grafana mandam sobre a origem da senha. */
export interface SecretSourceInput {
  readonly source?: SecretSource;
  readonly bitwardenItem?: string;
}

/** O que os formulários recebem sobre a origem da senha salva. */
export interface SecretSourceView {
  readonly source: SecretSource;
  readonly bitwardenItem: BitwardenItemRef | null;
}
