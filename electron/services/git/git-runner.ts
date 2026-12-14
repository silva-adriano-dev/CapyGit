import { spawn } from 'node:child_process';
import type { CommandLogEntry } from '../../../shared/types';

export class GitError extends Error {
  constructor(
    message: string,
    readonly exitCode: number,
    readonly args: readonly string[],
  ) {
    super(message);
    this.name = 'GitError';
  }
}

export interface GitRunOptions {
  /** Códigos de saída que não são erro (ex.: `git diff --no-index` devolve 1 quando há diferenças). */
  readonly allowedExitCodes?: readonly number[];
  /** Recebe o stderr conforme chega, para acompanhar o progresso de clone/fetch/push. */
  readonly onStderr?: (chunk: string) => void;
  /**
   * `false`: nunca pergunta credenciais (nem pelo app nem pelo gerenciador do sistema); se
   * precisar delas, o comando falha. Para buscas automáticas em segundo plano.
   */
  readonly interactive?: boolean;
  /** Encerra o comando se passar desse tempo. */
  readonly timeoutMs?: number;
  /** Leitura repetida em segundo plano (como a do Jenkins): não aparece no console. */
  readonly quiet?: boolean;
}

type CommandListener = (entry: CommandLogEntry) => void;

let commandListener: CommandListener | null = null;
let nextCommandId = 1;
let extraEnvironment: NodeJS.ProcessEnv = {};

/** Cada comando executado é relatado ao console da interface (X3). */
export function onGitCommand(listener: CommandListener): void {
  commandListener = listener;
}

/** Variáveis extras para todo comando, como o GIT_ASKPASS que pergunta credenciais ao app. */
export function setGitEnvironment(environment: NodeJS.ProcessEnv): void {
  extraEnvironment = environment;
}

/**
 * Executa o Git com argumentos em array (nunca via shell). Sem terminal: credenciais são
 * perguntadas pela interface (GIT_ASKPASS) ou a operação falha, nunca trava esperando entrada.
 */
export function runGit(
  cwd: string,
  args: readonly string[],
  options: GitRunOptions = {},
): Promise<string> {
  const startedAt = Date.now();
  const allowed = options.allowedExitCodes ?? [0];

  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd,
      env: gitEnvironment(options.interactive ?? true),
      windowsHide: true,
    });
    const timer = options.timeoutMs
      ? setTimeout(() => {
          child.kill();
          finish(-1, `O comando demorou mais de ${Math.round(options.timeoutMs! / 1000)} s.`);
        }, options.timeoutMs)
      : null;
    const stdout: Buffer[] = [];
    let stderr = '';
    let finished = false;

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      options.onStderr?.(text);
    });

    const finish = (exitCode: number, spawnError?: string) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      const ok = allowed.includes(exitCode);
      const error = ok
        ? undefined
        : cleanErrorMessage(spawnError ?? stderr) || `git saiu com código ${exitCode}`;
      if (!options.quiet)
        commandListener?.({
          id: nextCommandId++,
          cwd,
          args,
          startedAt,
          durationMs: Date.now() - startedAt,
          exitCode,
          error,
        });
      if (ok) resolve(Buffer.concat(stdout).toString('utf8'));
      else reject(new GitError(error ?? '', exitCode, args));
    };

    child.on('error', (error) => finish(-1, error.message));
    child.on('close', (code) => finish(code ?? -1));
    child.stdin.end();
  });
}

function gitEnvironment(interactive: boolean): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...extraEnvironment,
    // Vazio desliga o askpass do app; o Git Credential Manager também não abre janela.
    ...(interactive ? {} : { GIT_ASKPASS: '', SSH_ASKPASS: '', GCM_INTERACTIVE: 'never' }),
    GIT_TERMINAL_PROMPT: '0',
    // Leituras como `status` não disputam o index.lock com o terminal do usuário.
    GIT_OPTIONAL_LOCKS: '0',
    GIT_SSH_COMMAND: process.env['GIT_SSH_COMMAND'] ?? 'ssh -o BatchMode=yes',
  };
}

/** Remove dicas (`hint:`) e prefixos repetitivos para mostrar uma mensagem legível (X2). */
export function cleanErrorMessage(stderr: string): string {
  return stderr
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('hint:'))
    .map((line) => line.replace(/^(fatal|error): /, ''))
    .join('\n')
    .slice(0, 1200);
}
