export interface GitInstallation {
  /** Versão no formato `2.43.0`. */
  readonly version: string;
  /** Atende à versão mínima suportada pelo CapyGit. */
  readonly supported: boolean;
}

export interface AppInfo {
  readonly name: string;
  readonly version: string;
  /** Sistema (`linux`, `win32`, `darwin`); `browser` quando a interface roda fora do app. */
  readonly platform: string;
  /** `null` quando o Git não está instalado ou não está no PATH. */
  readonly git: GitInstallation | null;
}
