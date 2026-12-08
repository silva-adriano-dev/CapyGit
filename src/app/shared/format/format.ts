import type { FileStatus } from '../../../../shared/types';

const RELATIVE = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
const ABSOLUTE = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' });

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

/** "há 3 dias", "agora". `seconds` é um timestamp Unix. */
export function relativeDate(seconds: number, now = Date.now()): string {
  const diff = Math.round(seconds - now / 1000);
  for (const [unit, size] of UNITS) {
    if (Math.abs(diff) >= size) return RELATIVE.format(Math.trunc(diff / size), unit);
  }
  return 'agora';
}

export function absoluteDate(seconds: number): string {
  return ABSOLUTE.format(seconds * 1000);
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0][0];
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
}

/** Cor estável por autor, para o avatar. */
export function avatarColor(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(hash) % 360} 45% 42%)`;
}

export const STATUS_LETTER: Readonly<Record<FileStatus, string>> = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  typechange: 'T',
  conflicted: '!',
  untracked: 'U',
};

export const STATUS_LABEL: Readonly<Record<FileStatus, string>> = {
  added: 'adicionado',
  modified: 'modificado',
  deleted: 'removido',
  renamed: 'renomeado',
  copied: 'copiado',
  typechange: 'tipo alterado',
  conflicted: 'em conflito',
  untracked: 'novo (não rastreado)',
};

export function splitPath(path: string): { name: string; dir: string } {
  const index = path.lastIndexOf('/');
  return index === -1
    ? { name: path, dir: '' }
    : { name: path.slice(index + 1), dir: path.slice(0, index) };
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}
