import { isAbsolute, normalize } from 'node:path';

/** Tudo que chega do renderer passa por aqui antes de virar argumento do Git (plano §3.2). */
export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

const MAX_TEXT = 10_000;

export function text(value: unknown, field: string, { allowEmpty = false } = {}): string {
  if (typeof value !== 'string' || value.length > MAX_TEXT || value.includes('\0')) {
    throw new ValidationError(`Valor inválido em ${field}`);
  }
  if (!allowEmpty && value.trim() === '')
    throw new ValidationError(`${field} não pode ficar vazio`);
  return value;
}

/** Nomes de ref nunca podem começar com "-", senão o Git os leria como opção. */
export function refName(value: unknown, field = 'ref'): string {
  const name = text(value, field).trim();
  if (name.startsWith('-') || /[\s~^:?*[\\]/.test(name) || name.includes('..')) {
    throw new ValidationError(`Nome inválido: ${name}`);
  }
  return name;
}

export function sha(value: unknown): string {
  const hash = text(value, 'sha');
  if (!/^[0-9a-f]{4,64}$/i.test(hash)) throw new ValidationError('Hash de commit inválido');
  return hash;
}

export function relativePath(value: unknown): string {
  const path = text(value, 'caminho');
  const normalized = normalize(path);
  if (
    isAbsolute(path) ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.startsWith('..\\')
  ) {
    throw new ValidationError(`Caminho fora do repositório: ${path}`);
  }
  return path;
}

export function relativePaths(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 50_000) {
    throw new ValidationError('Lista de arquivos inválida');
  }
  return value.map(relativePath);
}

export function optionalRelativePaths(value: unknown): string[] {
  return Array.isArray(value) && value.length === 0 ? [] : relativePaths(value);
}

export function index(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 10_000) {
    throw new ValidationError('Índice inválido');
  }
  return value;
}

export function oneOf<T extends string>(value: unknown, options: readonly T[], field: string): T {
  if (!options.includes(value as T)) throw new ValidationError(`Valor inválido em ${field}`);
  return value as T;
}

/** URLs de clone aceitas: HTTPS, SSH (`ssh://` ou `git@host:caminho`) e `git://`. */
export function cloneUrl(value: unknown): string {
  const url = text(value, 'URL').trim();
  if (!/^(https:\/\/|ssh:\/\/|git:\/\/|[\w.-]+@[\w.-]+:)/.test(url)) {
    throw new ValidationError('Use uma URL HTTPS ou SSH (ex.: https://github.com/dono/repo.git)');
  }
  return url;
}

const MAX_FILE_CONTENT = 2 * 1024 * 1024;

/** Conteúdo de arquivo editado na interface: texto puro, sem limite de linhas mas com teto. */
export function fileContent(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_FILE_CONTENT)
    throw new ValidationError('Conteúdo de arquivo inválido');
  return value;
}
