import { existsSync, readFileSync } from 'node:fs';
import { basename, delimiter, dirname, join, win32 } from 'node:path';

/** Shell que o main sabe abrir: o renderer só escolhe pelo `id`, nunca manda caminho. */
export interface ShellDefinition {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly args: readonly string[];
}

export interface ShellEnvironment {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly exists: (path: string) => boolean;
  readonly readText: (path: string) => string | null;
}

export const SYSTEM_ENVIRONMENT: ShellEnvironment = {
  platform: process.platform,
  env: process.env,
  exists: existsSync,
  readText: (path) => {
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return null;
    }
  },
};

/** Primeiro executável com esse nome nas pastas do PATH. */
function inPath(name: string, system: ShellEnvironment): string | null {
  const path = system.env['PATH'] ?? system.env['Path'] ?? '';
  const separator = system.platform === 'win32' ? ';' : delimiter;
  for (const dir of path.split(separator)) {
    if (!dir) continue;
    const folder = dir.replace(/[\\/]+$/, '');
    const candidate = system.platform === 'win32' ? `${folder}\\${name}` : join(folder, name);
    if (system.exists(candidate)) return candidate;
  }
  return null;
}

function windowsShells(system: ShellEnvironment): ShellDefinition[] {
  const env = system.env;
  const root = env['SystemRoot'] ?? env['windir'] ?? 'C:\\Windows';
  const programFiles = [env['ProgramFiles'], env['ProgramW6432'], 'C:\\Program Files'].filter(
    (dir): dir is string => !!dir,
  );
  const shells: ShellDefinition[] = [];
  const add = (shell: ShellDefinition | null) => {
    if (shell && !shells.some((known) => known.path.toLowerCase() === shell.path.toLowerCase()))
      shells.push(shell);
  };
  const first = (candidates: (string | null)[]) =>
    candidates.find((path): path is string => !!path && system.exists(path)) ?? null;

  const pwsh = first([
    inPath('pwsh.exe', system),
    ...programFiles.map((dir) => `${dir}\\PowerShell\\7\\pwsh.exe`),
  ]);
  if (pwsh) add({ id: 'pwsh', label: 'PowerShell 7', path: pwsh, args: ['-NoLogo'] });

  const powershell = first([`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`]);
  if (powershell)
    add({ id: 'powershell', label: 'Windows PowerShell', path: powershell, args: ['-NoLogo'] });

  const cmd = first([env['ComSpec'] ?? null, `${root}\\System32\\cmd.exe`]);
  if (cmd) add({ id: 'cmd', label: 'Prompt de Comando', path: cmd, args: [] });

  // Git Bash: ao lado do git.exe instalado (…\Git\cmd\git.exe → …\Git\bin\bash.exe).
  const git = inPath('git.exe', system);
  const gitRoot = git ? win32.dirname(win32.dirname(git)) : null;
  const bash = first([
    gitRoot ? `${gitRoot}\\bin\\bash.exe` : null,
    ...programFiles.map((dir) => `${dir}\\Git\\bin\\bash.exe`),
  ]);
  if (bash) add({ id: 'git-bash', label: 'Git Bash', path: bash, args: ['--login', '-i'] });

  const wsl = first([`${root}\\System32\\wsl.exe`]);
  if (wsl) add({ id: 'wsl', label: 'WSL', path: wsl, args: [] });
  return shells;
}

const UNIX_SHELLS = ['bash', 'zsh', 'fish', 'sh'];

function unixShells(system: ShellEnvironment): ShellDefinition[] {
  const listed = (system.readText('/etc/shells') ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('/'));
  const candidates = [
    system.env['SHELL'],
    ...UNIX_SHELLS.flatMap((name) => [
      ...listed.filter((path) => basename(path) === name),
      `/bin/${name}`,
      `/usr/bin/${name}`,
    ]),
  ].filter((path): path is string => !!path);
  const shells: ShellDefinition[] = [];
  for (const path of candidates) {
    const name = basename(path);
    if (shells.some((shell) => shell.id === name) || !system.exists(path)) continue;
    shells.push({ id: name, label: name, path, args: [] });
  }
  return shells;
}

/** Shells disponíveis, o padrão primeiro (PowerShell 7 no Windows, o `$SHELL` no Linux/macOS). */
export function detectShells(system: ShellEnvironment = SYSTEM_ENVIRONMENT): ShellDefinition[] {
  return system.platform === 'win32' ? windowsShells(system) : unixShells(system);
}

/** Pasta do `claude` (Claude Code), procurada no PATH e onde os instaladores costumam pôr. */
export function findClaudeDir(system: ShellEnvironment = SYSTEM_ENVIRONMENT): string | null {
  const win = system.platform === 'win32';
  const names = win ? ['claude.exe', 'claude.cmd'] : ['claude'];
  for (const name of names) {
    const found = inPath(name, system);
    if (found) return win ? win32.dirname(found) : dirname(found);
  }
  const home = system.env[win ? 'USERPROFILE' : 'HOME'] ?? '';
  const appData = system.env['APPDATA'] ?? '';
  const candidates = win
    ? [
        `${home}\\.local\\bin\\claude.exe`,
        `${appData}\\npm\\claude.cmd`,
        `${home}\\AppData\\Roaming\\npm\\claude.cmd`,
      ]
    : [
        `${home}/.local/bin/claude`,
        `${home}/.claude/local/claude`,
        `${home}/.npm-global/bin/claude`,
        '/usr/local/bin/claude',
        '/opt/homebrew/bin/claude',
      ];
  const found = candidates.find((path) => !!home && system.exists(path));
  return found ? (win ? win32.dirname(found) : dirname(found)) : null;
}

/** Argumentos para o shell já abrir rodando o `claude` e continuar aberto depois que ele sair. */
export function claudeArgs(shell: ShellDefinition): string[] {
  switch (shell.id) {
    case 'cmd':
      return ['/k', 'claude'];
    case 'pwsh':
    case 'powershell':
      return ['-NoLogo', '-NoExit', '-Command', 'claude'];
    case 'git-bash':
      return ['--login', '-i', '-c', 'claude; exec bash --login -i'];
    default:
      // bash, zsh, fish, sh: modo interativo lê o .bashrc/.zshrc (onde o PATH do claude costuma estar).
      return ['-i', '-c', `claude; exec ${shell.path} -i`];
  }
}
