import { spawn } from 'node-pty';
import type { PtyFactory } from './terminal-service';

/** Cria o shell num pseudo-terminal de verdade (ConPTY no Windows), como o VS Code. */
export const spawnPty: PtyFactory = (shell, { cwd, cols, rows, env }) => {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) if (value !== undefined) clean[key] = value;
  return spawn(shell.path, [...shell.args], {
    name: 'xterm-256color',
    cwd,
    cols,
    rows,
    env: clean,
  });
};
