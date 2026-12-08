import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, Server, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Pergunta repassada à interface; `null` quando o usuário cancela. */
export type AskCredential = (prompt: string) => Promise<string | null>;

const MAX_REQUEST_BYTES = 8 * 1024;

/**
 * O Git roda o GIT_ASKPASS por um shell. O script só repassa a pergunta para o helper em Node,
 * usando o próprio executável do Electron em modo Node (o mesmo que o VS Code faz).
 */
const ASKPASS_SCRIPT = `#!/bin/sh
ELECTRON_RUN_AS_NODE=1 exec "$CAPYGIT_ASKPASS_NODE" "$CAPYGIT_ASKPASS_MAIN" "$@"
`;

/**
 * Recebe pedidos de credencial do helper por um socket local, protegido por um token aleatório
 * que só os processos do Git iniciados pelo app conhecem.
 */
export class AskpassServer {
  private readonly token = randomBytes(32).toString('hex');
  private server: Server | null = null;
  private directory: string | null = null;
  private environment: NodeJS.ProcessEnv = {};

  constructor(
    private readonly helperPath: string,
    private readonly ask: AskCredential,
  ) {}

  async start(): Promise<void> {
    this.directory = await mkdtemp(join(tmpdir(), 'capygit-askpass-'));
    const scriptPath = join(this.directory, 'askpass.sh');
    await writeFile(scriptPath, ASKPASS_SCRIPT, { mode: 0o700 });
    await chmod(scriptPath, 0o700);

    const handle =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\capygit-askpass-${randomBytes(8).toString('hex')}`
        : join(this.directory, 'socket');
    this.server = createServer({ allowHalfOpen: true }, (socket) => this.serve(socket));
    await new Promise<void>((resolve, reject) => {
      this.server?.once('error', reject);
      this.server?.listen(handle, resolve);
    });

    this.environment = {
      GIT_ASKPASS: scriptPath,
      CAPYGIT_ASKPASS_NODE: process.execPath,
      CAPYGIT_ASKPASS_MAIN: this.helperPath,
      CAPYGIT_ASKPASS_HANDLE: handle,
      CAPYGIT_ASKPASS_TOKEN: this.token,
    };
  }

  /** Variáveis que fazem o Git perguntar ao app em vez de falhar sem terminal. */
  env(): NodeJS.ProcessEnv {
    return this.environment;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) =>
      this.server ? this.server.close(() => resolve()) : resolve(),
    );
    this.server = null;
    if (this.directory) await rm(this.directory, { recursive: true, force: true });
  }

  private serve(socket: Socket): void {
    let request = '';
    socket.setEncoding('utf8');
    socket.on('error', () => socket.destroy());
    socket.on('data', (chunk: string) => {
      request += chunk;
      if (request.length > MAX_REQUEST_BYTES) socket.destroy();
    });
    socket.on('end', () => void this.answer(socket, request));
  }

  private async answer(socket: Socket, request: string): Promise<void> {
    const prompt = this.authorizedPrompt(request);
    const answer = prompt === null ? null : await this.ask(prompt).catch(() => null);
    socket.end(JSON.stringify({ answer }));
  }

  private authorizedPrompt(request: string): string | null {
    try {
      const { token, prompt } = JSON.parse(request) as { token: unknown; prompt: unknown };
      if (typeof token !== 'string' || typeof prompt !== 'string') return null;
      const expected = Buffer.from(this.token);
      const received = Buffer.from(token);
      if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
      return prompt;
    } catch {
      return null;
    }
  }
}
