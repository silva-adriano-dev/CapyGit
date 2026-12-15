import { clipboard } from 'electron';
import type { RepoRegistry } from '../services/repo/repo-registry';
import type { TerminalService } from '../services/terminal/terminal-service';
import { text, ValidationError } from '../utils/validate';
import { handle } from './handle';

/** O que se cola no terminal pode ser grande (um log, um arquivo): limite folgado. */
const MAX_INPUT = 1_000_000;

function input(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_INPUT)
    throw new ValidationError('Entrada inválida para o terminal');
  return value;
}

function size(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2000)
    throw new ValidationError(`Tamanho inválido em ${field}`);
  return value;
}

export function registerTerminalIpc({
  registry,
  terminals,
}: {
  readonly registry: RepoRegistry;
  readonly terminals: TerminalService;
}): void {
  handle('terminal:shells', async () => terminals.shells());

  handle('terminal:create', async (request, event) => {
    const repoId = text(request?.repoId, 'repositório');
    const cwd = registry.require(repoId);
    const sender = event.sender;
    const session = terminals.create(
      repoId,
      cwd,
      text(request?.shellId, 'shell'),
      size(request?.cols, 'colunas'),
      size(request?.rows, 'linhas'),
      {
        data: (id, data) => {
          if (!sender.isDestroyed()) sender.send('terminal:data', { id, data });
        },
        exit: (id, code) => {
          if (!sender.isDestroyed()) sender.send('terminal:exit', { id, code });
        },
      },
    );
    // Janela fechada ou recarregada: o shell não fica rodando sem ninguém ver.
    sender.once('destroyed', () => terminals.kill(session.id));
    sender.once('did-navigate', () => terminals.kill(session.id));
    return session;
  });

  handle('terminal:write', async (request) =>
    terminals.write(text(request?.id, 'terminal'), input(request?.data)),
  );
  handle('terminal:resize', async (request) =>
    terminals.resize(
      text(request?.id, 'terminal'),
      size(request?.cols, 'colunas'),
      size(request?.rows, 'linhas'),
    ),
  );
  handle('terminal:kill', async (request) => terminals.kill(text(request?.id, 'terminal')));
  handle('terminal:clipboard', async () => clipboard.readText());
}
