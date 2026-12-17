import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import type { FitAddon } from '@xterm/addon-fit';
import type { ITheme, Terminal } from '@xterm/xterm';
import type { TerminalSession, TerminalShell } from '../../../../shared/types';
import { CAPYGIT_API, errorMessage } from '../../core/api/capygit-api';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import { RepositoryStore } from '../../core/state/repository.store';
import { ThemeService } from '../../core/theme/theme.service';
import { preferences } from '../../core/preferences/preferences';

const SHELL_KEY = 'capygit.terminal.shell';

/** Terminal aberto como aparece na lista de abas do terminal. */
export interface TerminalTab extends TerminalSession {
  readonly exited: boolean;
}

interface Instance {
  readonly term: Terminal;
  readonly fit: FitAddon;
  /** Div que recebe o xterm; sai e volta para a tela sem perder o conteúdo. */
  readonly element: HTMLDivElement;
  opened: boolean;
  cols: number;
  rows: number;
}

/**
 * Terminais da aba Terminal. Cada um é um shell de verdade rodando na pasta do repositório;
 * continuam vivos ao trocar de aba ou de repositório e fecham com a aba do repositório.
 */
@Injectable({ providedIn: 'root' })
export class TerminalStore {
  private readonly api = inject(CAPYGIT_API);
  private readonly repository = inject(RepositoryStore);
  private readonly notifications = inject(NotificationsStore);
  private readonly theme = inject(ThemeService);

  readonly shells = signal<readonly TerminalShell[]>([]);
  readonly preferredShell = signal<string | null>(preferences.get(SHELL_KEY));
  private readonly all = signal<readonly TerminalTab[]>([]);
  private readonly activeByRepo = signal<ReadonlyMap<string, string>>(new Map());
  private readonly instances = new Map<string, Instance>();
  readonly creating = signal(false);

  /** Terminais do repositório aberto. */
  readonly tabs = computed(() => {
    const repoId = this.repository.repo()?.id;
    return this.all().filter((tab) => tab.repoId === repoId);
  });
  readonly activeId = computed(() => {
    const repoId = this.repository.repo()?.id;
    const tabs = this.tabs();
    const chosen = repoId ? this.activeByRepo().get(repoId) : undefined;
    return tabs.find((tab) => tab.id === chosen)?.id ?? tabs.at(-1)?.id ?? null;
  });
  /** Shell do botão principal: o último escolhido, se ainda existir; senão o padrão. */
  readonly defaultShell = computed(() => {
    const shells = this.shells();
    return shells.find((shell) => shell.id === this.preferredShell()) ?? shells[0] ?? null;
  });

  constructor() {
    this.api.on('terminal:data', ({ id, data }) => this.instances.get(id)?.term.write(data));
    this.api.on('terminal:exit', ({ id, code }) => {
      this.instances
        .get(id)
        ?.term.write(
          `\r\n\x1b[2m[processo encerrado${code ? ` com código ${code}` : ''}]\x1b[0m\r\n`,
        );
      this.all.update((tabs) =>
        tabs.map((tab) => (tab.id === id ? { ...tab, exited: true } : tab)),
      );
    });
    // Repositório fechado: os terminais dele fecham junto.
    effect(() => {
      const open = new Set(this.repository.tabs().map((tab) => tab.id));
      untracked(() => {
        for (const tab of this.all()) if (!open.has(tab.repoId)) this.close(tab.id);
      });
    });
    // Tema claro/escuro: as cores do terminal acompanham.
    effect(() => {
      this.theme.preference();
      untracked(() => requestAnimationFrame(() => this.applyTheme()));
    });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.applyTheme());
  }

  async loadShells(): Promise<void> {
    if (this.shells().length) return;
    try {
      this.shells.set(await this.api.invoke('terminal:shells'));
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    }
  }

  select(id: string): void {
    const repoId = this.repository.repo()?.id;
    if (!repoId) return;
    this.activeByRepo.update((map) => new Map(map).set(repoId, id));
  }

  async create(shellId?: string): Promise<void> {
    const repo = this.repository.repo();
    const shell = shellId ?? this.defaultShell()?.id;
    if (!repo || !shell || this.creating()) return;
    this.creating.set(true);
    try {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
      ]);
      const term = new Terminal({
        fontFamily: cssValue('--capy-font-mono') || 'monospace',
        fontSize: 13,
        lineHeight: 1.15,
        cursorBlink: true,
        scrollback: 5000,
        allowProposedApi: true,
        theme: resolveTheme(),
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      const session = await this.api.invoke('terminal:create', {
        repoId: repo.id,
        shellId: shell,
        cols: 100,
        rows: 24,
      });
      const element = document.createElement('div');
      element.className = 'terminal-instance';
      const instance: Instance = { term, fit, element, opened: false, cols: 100, rows: 24 };
      this.instances.set(session.id, instance);
      term.onData((data) => void this.send(session.id, data));
      term.attachCustomKeyEventHandler((event) => this.handleKey(session.id, term, event));
      element.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        void this.copyOrPaste(term);
      });
      this.all.update((tabs) => [...tabs, { ...session, exited: false }]);
      this.select(session.id);
      if (shellId) {
        this.preferredShell.set(shellId);
        preferences.set(SHELL_KEY, shellId);
      }
    } catch (error) {
      this.notifications.show('error', errorMessage(error));
    } finally {
      this.creating.set(false);
    }
  }

  /** Coloca o terminal no contêiner da aba (abre o xterm na primeira vez) e foca. */
  attach(id: string, container: HTMLElement): void {
    const instance = this.instances.get(id);
    if (!instance) return;
    if (instance.element.parentElement !== container) container.replaceChildren(instance.element);
    if (!instance.opened) {
      instance.term.open(instance.element);
      instance.opened = true;
    }
    this.fit(id);
    instance.term.focus();
  }

  /** Ajusta colunas e linhas ao tamanho da aba e avisa o shell. */
  fit(id: string): void {
    const instance = this.instances.get(id);
    if (!instance?.opened || !instance.element.isConnected) return;
    try {
      instance.fit.fit();
    } catch {
      return;
    }
    const { cols, rows } = instance.term;
    if (cols === instance.cols && rows === instance.rows) return;
    instance.cols = cols;
    instance.rows = rows;
    void this.api.invoke('terminal:resize', { id, cols, rows }).catch(() => undefined);
  }

  close(id: string): void {
    const tab = this.all().find((item) => item.id === id);
    if (!tab) return;
    if (!tab.exited) void this.api.invoke('terminal:kill', { id }).catch(() => undefined);
    this.instances.get(id)?.term.dispose();
    this.instances.get(id)?.element.remove();
    this.instances.delete(id);
    this.all.update((tabs) => tabs.filter((item) => item.id !== id));
  }

  private async send(id: string, data: string): Promise<void> {
    try {
      await this.api.invoke('terminal:write', { id, data });
    } catch {
      // Terminal já encerrado: a tela já mostra o aviso.
    }
  }

  /**
   * Atalhos como no Windows Terminal: Ctrl+C copia se houver seleção (senão interrompe),
   * Ctrl+V e Ctrl+Shift+V colam, Ctrl+Shift+C copia. Shift+Enter quebra linha no Claude.
   */
  private handleKey(id: string, term: Terminal, event: KeyboardEvent): boolean {
    if (event.type !== 'keydown') return true;
    const key = event.key.toLowerCase();
    const ctrl = event.ctrlKey && !event.altKey && !event.metaKey;
    if (ctrl && key === 'c' && (event.shiftKey || term.hasSelection())) {
      if (term.hasSelection()) void navigator.clipboard.writeText(term.getSelection());
      term.clearSelection();
      return false;
    }
    if (ctrl && key === 'v') {
      void this.paste(term);
      return false;
    }
    if (event.key === 'Enter' && event.shiftKey && !event.ctrlKey && !event.altKey) {
      void this.send(id, '\x1b\r');
      return false;
    }
    return true;
  }

  /** Botão direito: copia a seleção, ou cola se não houver nada selecionado. */
  private async copyOrPaste(term: Terminal): Promise<void> {
    if (term.hasSelection()) {
      await navigator.clipboard.writeText(term.getSelection());
      term.clearSelection();
    } else {
      await this.paste(term);
    }
    term.focus();
  }

  private async paste(term: Terminal): Promise<void> {
    const text = await this.api.invoke('terminal:clipboard').catch(() => '');
    if (text) term.paste(text);
  }

  private applyTheme(): void {
    const theme = resolveTheme();
    for (const { term } of this.instances.values()) term.options.theme = theme;
  }
}

/** Valor de uma variável do tema, resolvido (as cores usam `light-dark()`). */
function cssValue(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function resolveColor(variable: string): string {
  const probe = document.createElement('span');
  probe.style.color = `var(${variable})`;
  probe.style.display = 'none';
  document.body.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

function resolveTheme(): ITheme {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const scheme = getComputedStyle(document.documentElement).colorScheme;
  // `color-scheme` vem do ThemeService: "dark", "light" ou "light dark" (segue o sistema).
  const isDark = scheme === 'dark' || (scheme !== 'light' && dark);
  return {
    background: resolveColor('--capy-surface'),
    foreground: resolveColor('--capy-text'),
    cursor: resolveColor('--capy-accent'),
    cursorAccent: resolveColor('--capy-surface'),
    selectionBackground: isDark ? 'rgba(240, 163, 94, 0.3)' : 'rgba(194, 102, 31, 0.25)',
    ...(isDark ? DARK_ANSI : LIGHT_ANSI),
  };
}

const DARK_ANSI: ITheme = {
  black: '#1a1e24',
  red: '#ff7b6e',
  green: '#4fd19a',
  yellow: '#e7cf5b',
  blue: '#5b9cf0',
  magenta: '#c792ea',
  cyan: '#3fb5c9',
  white: '#dfe4ec',
  brightBlack: '#5d6674',
  brightRed: '#ff9d93',
  brightGreen: '#7ee0b5',
  brightYellow: '#f2df8a',
  brightBlue: '#89b8f5',
  brightMagenta: '#dab2f0',
  brightCyan: '#74cddc',
  brightWhite: '#ffffff',
};

const LIGHT_ANSI: ITheme = {
  black: '#1d2430',
  red: '#c0362c',
  green: '#1f8a5b',
  yellow: '#a15c00',
  blue: '#1d5fd6',
  magenta: '#8839ef',
  cyan: '#0e7490',
  white: '#8a94a3',
  brightBlack: '#5b6676',
  brightRed: '#d9534a',
  brightGreen: '#2ea36f',
  brightYellow: '#b8740f',
  brightBlue: '#3b78e7',
  brightMagenta: '#9d5cf2',
  brightCyan: '#1590ad',
  brightWhite: '#1d2430',
};
