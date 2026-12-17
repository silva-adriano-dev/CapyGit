export interface GitInstallation {
  /** Versão no formato `2.43.0`. */
  readonly version: string;
  /** Atende à versão mínima suportada pelo CapyGit. */
  readonly supported: boolean;
}

/** As duas versões do CapyGit: a mesma interface, com o processo principal em Electron ou em Rust. */
export type AppVariant = 'electron' | 'rust';

export interface AppInfo {
  readonly name: string;
  readonly version: string;
  /** `process.platform` no Electron; `browser` quando a interface roda fora dele. */
  readonly platform: string;
  /** `null` quando o Git não está instalado ou não está no PATH. */
  readonly git: GitInstallation | null;
  /** A outra versão do CapyGit, quando ela está instalada e dá para trocar para ela. */
  readonly alternate?: { readonly variant: AppVariant; readonly name: string } | null;
}
