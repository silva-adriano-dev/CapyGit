/** Configurações por projeto, gravadas em `.git/capygit.json` do repositório. */
export interface ProjectSettings {
  /** Branches de destino que pedem confirmação antes do push. */
  readonly confirmPushTo: readonly string[];
  /** Branches protegidas para as quais o usuário marcou "Não perguntar novamente". */
  readonly dontAskPushTo: readonly string[];
}

export const DEFAULT_CONFIRM_PUSH_TO: readonly string[] = ['develop', 'develop-teste', 'master'];
