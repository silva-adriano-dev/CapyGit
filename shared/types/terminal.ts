/** Shell que dá para abrir na aba Terminal (PowerShell, cmd, Git Bash, bash, zsh…). */
export interface TerminalShell {
  readonly id: string;
  readonly label: string;
}

/** Terminal aberto: um processo de shell rodando na pasta do repositório. */
export interface TerminalSession {
  readonly id: string;
  readonly repoId: string;
  readonly label: string;
}
