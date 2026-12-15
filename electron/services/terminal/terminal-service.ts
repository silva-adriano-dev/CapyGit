import { randomUUID } from 'node:crypto';
import type { TerminalSession, TerminalShell } from '../../../shared/types';
import { claudeArgs, type ShellDefinition } from './terminal-shells';

/** Opção "Claude" do menu: o shell padrão já abrindo o Claude Code. */
export const CLAUDE_SHELL_ID = 'claude';

/** O pedaço do node-pty que o serviço usa: dá para trocar por um falso nos testes. */
export interface Pty {
  onData(listener: (data: string) => void): unknown;
  onExit(listener: (event: { exitCode: number }) => void): unknown;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export type PtyFactory = (
  shell: ShellDefinition,
  options: { cwd: string; cols: number; rows: number; env: NodeJS.ProcessEnv },
) => Pty;

export interface TerminalOutput {
  data(id: string, data: string): void;
  exit(id: string, code: number): void;
}

/** Junta a saída por alguns milissegundos: menos mensagens para a tela num `npm install`. */
const FLUSH_MS = 8;

interface Running {
  readonly session: TerminalSession;
  readonly pty: Pty;
  readonly output: TerminalOutput;
  buffer: string;
  timer: ReturnType<typeof setTimeout> | null;
}

/** Terminais abertos na aba Terminal: um shell por sessão, rodando na pasta do repositório. */
export class TerminalService {
  private readonly running = new Map<string, Running>();
  private shellCache: ShellDefinition[] | null = null;

  constructor(
    private readonly spawn: PtyFactory,
    private readonly detect: () => ShellDefinition[],
    private readonly env: NodeJS.ProcessEnv = process.env,
    /** Pasta do `claude` fora do PATH, para acrescentar ao PATH do terminal. */
    private readonly findClaude: () => string | null = () => null,
  ) {}

  shells(): TerminalShell[] {
    return this.definitions().map(({ id, label }) => ({ id, label }));
  }

  create(
    repoId: string,
    cwd: string,
    shellId: string,
    cols: number,
    rows: number,
    output: TerminalOutput,
  ): TerminalSession {
    const shell = this.definitions().find((known) => known.id === shellId);
    if (!shell) throw new Error(`Shell não encontrado: ${shellId}`);
    const env: NodeJS.ProcessEnv = {
      ...this.env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      TERM_PROGRAM: 'CapyGit',
    };
    if (shell.id === CLAUDE_SHELL_ID) this.addClaudeToPath(env);
    const pty = this.spawn(shell, { cwd, cols, rows, env });
    const session: TerminalSession = { id: randomUUID(), repoId, label: shell.label };
    const entry: Running = { session, pty, output, buffer: '', timer: null };
    this.running.set(session.id, entry);
    pty.onData((data) => {
      entry.buffer += data;
      entry.timer ??= setTimeout(() => this.flush(entry), FLUSH_MS);
    });
    pty.onExit(({ exitCode }) => {
      this.flush(entry);
      this.running.delete(session.id);
      output.exit(session.id, exitCode);
    });
    return session;
  }

  write(id: string, data: string): void {
    this.running.get(id)?.pty.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    try {
      this.running.get(id)?.pty.resize(cols, rows);
    } catch {
      // O processo pode ter acabado entre a mensagem e o resize.
    }
  }

  kill(id: string): void {
    const entry = this.running.get(id);
    if (!entry) return;
    this.running.delete(id);
    if (entry.timer) clearTimeout(entry.timer);
    try {
      entry.pty.kill();
    } catch {
      // Já tinha terminado.
    }
  }

  /** Fecha todos (ao sair do app ou quando a janela que os abriu some). */
  killAll(filter: (session: TerminalSession) => boolean = () => true): void {
    for (const { session } of [...this.running.values()])
      if (filter(session)) this.kill(session.id);
  }

  private flush(entry: Running): void {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    if (!entry.buffer) return;
    const data = entry.buffer;
    entry.buffer = '';
    entry.output.data(entry.session.id, data);
  }

  private definitions(): ShellDefinition[] {
    if (!this.shellCache) {
      const shells = this.detect();
      // O WSL tem outro sistema por dentro: o Claude abre no primeiro shell do Windows/Unix.
      const base = shells.find((shell) => shell.id !== 'wsl');
      this.shellCache = base
        ? [
            ...shells,
            { id: CLAUDE_SHELL_ID, label: 'Claude', path: base.path, args: claudeArgs(base) },
          ]
        : shells;
    }
    return this.shellCache;
  }

  /** No Windows a variável costuma ser `Path`: acrescenta na que já existe. */
  private addClaudeToPath(env: NodeJS.ProcessEnv): void {
    const dir = this.findClaude();
    if (!dir) return;
    const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
    const separator = process.platform === 'win32' ? ';' : ':';
    env[key] = env[key] ? `${dir}${separator}${env[key]}` : dir;
  }
}
