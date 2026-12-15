import { describe, expect, it, vi } from 'vitest';
import { TerminalService, type Pty } from './terminal-service';
import { claudeArgs, detectShells, findClaudeDir, type ShellEnvironment } from './terminal-shells';

function windows(files: string[], env: NodeJS.ProcessEnv = {}): ShellEnvironment {
  const existing = new Set(files.map((file) => file.toLowerCase()));
  return {
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows', ComSpec: 'C:\\Windows\\System32\\cmd.exe', ...env },
    exists: (path) => existing.has(path.toLowerCase()),
    readText: () => null,
  };
}

describe('detectShells', () => {
  it('no Windows acha PowerShell 7, Windows PowerShell, cmd, Git Bash (ao lado do git) e WSL', () => {
    const shells = detectShells(
      windows(
        [
          'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
          'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
          'C:\\Windows\\System32\\cmd.exe',
          'D:\\Ferramentas\\Git\\cmd\\git.exe',
          'D:\\Ferramentas\\Git\\bin\\bash.exe',
          'C:\\Windows\\System32\\wsl.exe',
        ],
        {
          PATH: 'C:\\Windows\\System32;D:\\Ferramentas\\Git\\cmd',
          ProgramFiles: 'C:\\Program Files',
        },
      ),
    );
    expect(shells.map((shell) => [shell.id, shell.path])).toEqual([
      ['pwsh', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'],
      ['powershell', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'],
      ['cmd', 'C:\\Windows\\System32\\cmd.exe'],
      ['git-bash', 'D:\\Ferramentas\\Git\\bin\\bash.exe'],
      ['wsl', 'C:\\Windows\\System32\\wsl.exe'],
    ]);
  });

  it('no Windows sem PowerShell 7 nem Git, o padrão vira o Windows PowerShell', () => {
    const shells = detectShells(
      windows([
        'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
        'C:\\Windows\\System32\\cmd.exe',
      ]),
    );
    expect(shells.map((shell) => shell.id)).toEqual(['powershell', 'cmd']);
  });

  it('no Linux põe o $SHELL primeiro e não repete', () => {
    const shells = detectShells({
      platform: 'linux',
      env: { SHELL: '/usr/bin/zsh' },
      exists: (path) => ['/usr/bin/zsh', '/bin/bash', '/usr/bin/bash', '/bin/sh'].includes(path),
      readText: () => '# comentário\n/bin/sh\n/bin/bash\n/usr/bin/bash\n/usr/bin/zsh\n',
    });
    expect(shells.map((shell) => [shell.id, shell.path])).toEqual([
      ['zsh', '/usr/bin/zsh'],
      ['bash', '/bin/bash'],
      ['sh', '/bin/sh'],
    ]);
  });
});

describe('TerminalService', () => {
  function fakePty() {
    let onData: (data: string) => void = () => undefined;
    let onExit: (event: { exitCode: number }) => void = () => undefined;
    const pty: Pty & { emit(data: string): void; end(code: number): void } = {
      onData: (listener) => (onData = listener),
      onExit: (listener) => (onExit = listener),
      write: vi.fn(),
      resize: vi.fn(),
      kill: vi.fn(),
      emit: (data) => onData(data),
      end: (code) => onExit({ exitCode: code }),
    };
    return pty;
  }

  it('abre o shell escolhido na pasta, junta a saída e avisa o fim', async () => {
    vi.useFakeTimers();
    const pty = fakePty();
    const spawn = vi.fn(() => pty);
    const service = new TerminalService(
      spawn,
      () => [{ id: 'bash', label: 'bash', path: '/bin/bash', args: [] }],
      { PATH: '/bin' },
    );
    const output = { data: vi.fn(), exit: vi.fn() };
    const session = service.create('repo-1', '/repo', 'bash', 120, 30, output);

    expect(spawn).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/bin/bash' }),
      expect.objectContaining({ cwd: '/repo', cols: 120, rows: 30 }),
    );
    expect(session).toMatchObject({ repoId: 'repo-1', label: 'bash' });

    pty.emit('um ');
    pty.emit('dois');
    expect(output.data).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20);
    expect(output.data).toHaveBeenCalledExactlyOnceWith(session.id, 'um dois');

    service.write(session.id, 'ls\r');
    expect(pty.write).toHaveBeenCalledWith('ls\r');

    pty.end(0);
    expect(output.exit).toHaveBeenCalledWith(session.id, 0);
    vi.useRealTimers();
  });

  it('recusa shell desconhecido e fecha todos ao sair', () => {
    const pty = fakePty();
    const service = new TerminalService(
      () => pty,
      () => [{ id: 'bash', label: 'bash', path: '/bin/bash', args: [] }],
    );
    const output = { data: vi.fn(), exit: vi.fn() };
    expect(() => service.create('r', '/repo', 'C:\\virus.exe', 80, 24, output)).toThrow(
      /Shell não encontrado/,
    );
    service.create('r', '/repo', 'bash', 80, 24, output);
    service.killAll();
    expect(pty.kill).toHaveBeenCalledOnce();
  });
});

describe('opção Claude', () => {
  it('acha o claude no PATH ou onde o instalador põe', () => {
    expect(
      findClaudeDir(
        windows(['C:\\Users\\ana\\.local\\bin\\claude.exe'], { USERPROFILE: 'C:\\Users\\ana' }),
      ),
    ).toBe('C:\\Users\\ana\\.local\\bin');
    expect(findClaudeDir(windows(['C:\\npm\\claude.cmd'], { PATH: 'C:\\Windows;C:\\npm' }))).toBe(
      'C:\\npm',
    );
    expect(findClaudeDir(windows([], { USERPROFILE: 'C:\\Users\\ana' }))).toBeNull();
  });

  it('abre o shell já rodando o claude e mantém o shell depois', () => {
    expect(claudeArgs({ id: 'cmd', label: '', path: 'cmd.exe', args: [] })).toEqual([
      '/k',
      'claude',
    ]);
    expect(claudeArgs({ id: 'pwsh', label: '', path: 'pwsh.exe', args: [] })).toEqual([
      '-NoLogo',
      '-NoExit',
      '-Command',
      'claude',
    ]);
    expect(claudeArgs({ id: 'bash', label: '', path: '/bin/bash', args: [] })).toEqual([
      '-i',
      '-c',
      'claude; exec /bin/bash -i',
    ]);
  });

  it('o serviço lista "Claude" por último, usa o shell padrão e põe a pasta do claude no PATH', () => {
    const spawn = vi.fn(() => ({
      onData: () => undefined,
      onExit: () => undefined,
      write: () => undefined,
      resize: () => undefined,
      kill: () => undefined,
    }));
    const service = new TerminalService(
      spawn,
      () => [
        { id: 'wsl', label: 'WSL', path: 'wsl.exe', args: [] },
        { id: 'cmd', label: 'Prompt de Comando', path: 'C:\\Windows\\System32\\cmd.exe', args: [] },
      ],
      { Path: 'C:\\Windows' },
      () => 'C:\\Users\\ana\\.local\\bin',
    );
    expect(service.shells().map((shell) => shell.id)).toEqual(['wsl', 'cmd', 'claude']);
    const session = service.create('r', 'C:\\repo', 'claude', 80, 24, {
      data: () => undefined,
      exit: () => undefined,
    });
    expect(session.label).toBe('Claude');
    const [shell, options] = spawn.mock.calls[0] as unknown as [
      { path: string; args: string[] },
      { env: NodeJS.ProcessEnv },
    ];
    expect(shell).toMatchObject({ path: 'C:\\Windows\\System32\\cmd.exe', args: ['/k', 'claude'] });
    expect(options.env['Path']).toMatch(/^C:\\Users\\ana\\.local\\bin[;:]C:\\Windows$/);
    expect(options.env).not.toHaveProperty('PATH');
  });
});
