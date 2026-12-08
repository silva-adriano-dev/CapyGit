import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AskpassServer } from './askpass-server';

const HELPER = join(__dirname, '..', '..', 'askpass-helper.ts');

let server: AskpassServer | null = null;

afterEach(async () => {
  await server?.stop();
  server = null;
});

async function startServer(ask: (prompt: string) => Promise<string | null>) {
  server = new AskpassServer(HELPER, ask);
  await server.start();
  return server;
}

/** Pede uma credencial ao Git sem nenhum credential helper: ele só pode perguntar via askpass. */
function credentialFill(env: NodeJS.ProcessEnv): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    const child = spawn('git', ['-c', 'credential.helper=', 'credential', 'fill'], {
      env: {
        ...process.env,
        ...env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
      },
    });
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.on('close', (code) => resolve({ code: code ?? -1, stdout }));
    child.stdin.end('protocol=https\nhost=example.com\n\n');
  });
}

describe('AskpassServer', () => {
  it('o Git pergunta usuário e senha ao app e recebe as respostas', async () => {
    const prompts: string[] = [];
    const askpass = await startServer(async (prompt) => {
      prompts.push(prompt);
      return prompt.startsWith('Username') ? 'ana' : 'token com espaço';
    });

    const { code, stdout } = await credentialFill(askpass.env());

    expect(code).toBe(0);
    expect(prompts[0]).toMatch(/^Username for 'https:\/\/example.com'/);
    expect(prompts[1]).toMatch(/^Password for 'https:\/\/ana@example.com'/);
    expect(stdout).toContain('username=ana\n');
    expect(stdout).toContain('password=token com espaço\n');
  });

  it('cancelar faz o Git desistir em vez de travar', async () => {
    const askpass = await startServer(async () => null);

    const { code } = await credentialFill(askpass.env());

    expect(code).not.toBe(0);
  });

  it('recusa pedidos sem o token do app', async () => {
    let asked = false;
    const askpass = await startServer(async () => {
      asked = true;
      return 'segredo';
    });

    const response = await new Promise<string>((resolve) => {
      const socket = connect(askpass.env()['CAPYGIT_ASKPASS_HANDLE'] ?? '', () =>
        socket.end(JSON.stringify({ token: 'errado', prompt: 'Password: ' })),
      );
      let data = '';
      socket.on('data', (chunk) => (data += chunk.toString()));
      socket.on('end', () => resolve(data));
    });

    expect(JSON.parse(response)).toEqual({ answer: null });
    expect(asked).toBe(false);
  });
});
