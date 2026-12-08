import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { FileContent } from '../../../shared/types';

/** Acima disso o arquivo não é mostrado nem editado: o editor da interface não foi feito para isso. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const BINARY_SNIFF_BYTES = 8000;

export class WorkingFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkingFileError';
  }
}

/** Mesmo critério do Git: um byte nulo no começo do arquivo indica binário. */
export function looksBinary(content: Buffer | string): boolean {
  return typeof content === 'string'
    ? content.slice(0, BINARY_SNIFF_BYTES).includes('\0')
    : content.subarray(0, BINARY_SNIFF_BYTES).includes(0);
}

export async function readWorkingFile(root: string, path: string): Promise<FileContent> {
  const absolute = await resolveInside(root, path);
  const stats = await lstat(absolute).catch(() => null);
  if (!stats?.isFile()) return { kind: 'missing' };
  if (stats.size > MAX_FILE_BYTES) return { kind: 'tooLarge', size: stats.size };
  const content = await readFile(absolute);
  return looksBinary(content)
    ? { kind: 'binary' }
    : { kind: 'text', content: content.toString('utf8') };
}

/** Só sobrescreve arquivos comuns que já existem na working tree, nunca dentro de `.git`. */
export async function writeWorkingFile(root: string, path: string, content: string): Promise<void> {
  if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES)
    throw new WorkingFileError('Arquivo grande demais para salvar pelo editor');
  const absolute = await resolveInside(root, path);
  const stats = await lstat(absolute).catch(() => null);
  if (!stats?.isFile()) throw new WorkingFileError(`Arquivo não encontrado: ${path}`);
  await writeFile(absolute, content, 'utf8');
}

/**
 * Resolve o caminho e confirma que ele (seguindo links simbólicos) continua dentro do
 * repositório e fora da pasta `.git`.
 */
async function resolveInside(root: string, path: string): Promise<string> {
  const realRoot = await realpath(root);
  const absolute = resolve(realRoot, path);
  const real = await realpath(absolute).catch(() => absolute);
  const inside = relative(realRoot, real);
  const firstSegment = inside.split(sep)[0];
  if (inside === '' || isAbsolute(inside) || firstSegment === '..' || firstSegment === '.git')
    throw new WorkingFileError(`Caminho fora da working tree: ${path}`);
  return real;
}
