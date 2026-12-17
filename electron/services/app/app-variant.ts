import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, win32 } from 'node:path';
import type { AppVariant } from '../../../shared/types';

const SELF: AppVariant = 'electron';
const OTHER: AppVariant = 'rust';
/** Marca o processo aberto por uma troca: ele nunca redireciona de novo (sem vai e volta). */
const SWITCHED_VAR = 'CAPYGIT_TROCA';
export const VARIANT_FILE = 'capygit-versao.json';

/** O que o serviço usa do sistema: dá para trocar por um falso nos testes. */
export interface VariantSystem {
  readonly platform: NodeJS.Platform;
  /** Pasta de configuração do sistema (`~/.config`, `%APPDATA%`), compartilhada com a versão Rust. */
  readonly configDir: string;
  /** `%LOCALAPPDATA%` no Windows. */
  readonly localAppData: string | null;
  /** Onde este app está instalado; `null` fora do app empacotado (aí nada disso vale). */
  readonly ownPath: string | null;
  readonly env: NodeJS.ProcessEnv;
  exists(path: string): boolean;
  readText(path: string): string | null;
  writeText(path: string, text: string): void;
  launch(path: string, env: NodeJS.ProcessEnv): void;
}

interface VariantFile {
  padrao?: unknown;
  caminhos?: Record<string, unknown>;
  [other: string]: unknown;
}

export function systemVariant(options: {
  packaged: boolean;
  configDir: string;
  execPath: string;
}): VariantSystem {
  const env = process.env;
  const testing = !!env['CAPYGIT_TESTAR_VERSOES'];
  return {
    platform: process.platform,
    configDir: options.configDir,
    localAppData: env['LOCALAPPDATA'] ?? null,
    // No AppImage, o executável de dentro dele muda a cada vez: vale o próprio AppImage.
    ownPath: options.packaged || testing ? (env['APPIMAGE'] ?? options.execPath) : null,
    env,
    exists: existsSync,
    readText: (path) => {
      try {
        return readFileSync(path, 'utf8');
      } catch {
        return null;
      }
    },
    writeText: (path, text) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(`${path}.tmp`, text);
      renameSync(`${path}.tmp`, path);
    },
    launch: (path, childEnv) => {
      const child = spawn(path, [], {
        cwd: dirname(path),
        detached: true,
        stdio: 'ignore',
        env: childEnv,
      });
      child.unref();
    },
  };
}

/**
 * Versão padrão do CapyGit (Electron ou Rust), num arquivo compartilhado pelas duas. Cada
 * versão grava ali onde está instalada; ao abrir, a que não é a padrão abre a outra e se fecha.
 */
export class AppVariants {
  constructor(private readonly system: VariantSystem) {}

  private get file(): string {
    return (this.system.platform === 'win32' ? win32.join : join)(
      this.system.configDir,
      VARIANT_FILE,
    );
  }

  private read(): VariantFile {
    try {
      const parsed: unknown = JSON.parse(this.system.readText(this.file) ?? '');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as VariantFile)
        : {};
    } catch {
      return {};
    }
  }

  private write(data: VariantFile): void {
    try {
      this.system.writeText(this.file, JSON.stringify(data, null, 2));
    } catch {
      // Sem como gravar: segue com a versão aberta.
    }
  }

  private get enabled(): boolean {
    return this.system.ownPath !== null;
  }

  /** Onde o instalador de cada sistema costuma pôr a versão Rust. */
  private knownRustPaths(): string[] {
    const { platform, localAppData } = this.system;
    if (platform === 'win32')
      return localAppData ? [win32.join(localAppData, 'CapyGit Rust', 'capygit-rust.exe')] : [];
    if (platform === 'darwin')
      return ['/Applications/CapyGit Rust.app/Contents/MacOS/capygit-rust'];
    return ['/usr/bin/capygit-rust'];
  }

  /** Caminho da versão Rust, se ela estiver instalada. */
  otherPath(): string | null {
    const recorded = this.read().caminhos?.[OTHER];
    const candidates = [
      ...(typeof recorded === 'string' ? [recorded] : []),
      ...this.knownRustPaths(),
    ];
    return candidates.find((path) => this.system.exists(path)) ?? null;
  }

  /** Grava onde esta versão está, para a outra conseguir abri-la. */
  recordSelf(): void {
    const own = this.system.ownPath;
    if (!own) return;
    const data = this.read();
    if (data.caminhos?.[SELF] === own) return;
    this.write({ ...data, caminhos: { ...data.caminhos, [SELF]: own } });
  }

  setDefault(variant: AppVariant): void {
    this.write({ ...this.read(), padrao: variant });
  }

  private launchOther(): void {
    const path = this.otherPath();
    if (!path) throw new Error('A versão Rust do CapyGit não está instalada.');
    this.system.launch(path, { ...this.system.env, [SWITCHED_VAR]: '1' });
  }

  /** Ao abrir: se a padrão é a outra e ela está instalada, abre a outra. `true` = fechar este. */
  redirectOnStart(): boolean {
    if (!this.enabled) return false;
    if (this.system.env[SWITCHED_VAR]) {
      delete this.system.env[SWITCHED_VAR];
      return false;
    }
    if (this.read().padrao !== OTHER || !this.otherPath()) return false;
    try {
      this.launchOther();
      return true;
    } catch {
      return false;
    }
  }

  /** As duas versões instaladas e nenhuma escolhida ainda: perguntar qual será a padrão. */
  needsChoice(): boolean {
    return this.enabled && this.read().padrao === undefined && this.otherPath() !== null;
  }

  /** Para o `app:info`: a outra versão, quando dá para trocar para ela. */
  alternate(): { variant: AppVariant; name: string } | null {
    return this.enabled && this.otherPath() ? { variant: OTHER, name: 'CapyGit Rust' } : null;
  }

  /** Troca pela interface: a outra vira a padrão até a pessoa trocar de novo. */
  switchToOther(): void {
    this.launchOther();
    this.setDefault(OTHER);
  }
}
