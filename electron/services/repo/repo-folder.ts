import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Repositórios de uma pasta: ela mesma e as subpastas diretas que têm `.git`. Não desce mais
 * que um nível. Pastas ocultas ficam de fora.
 */
export function findRepositories(folder: string): string[] {
  const found = existsSync(join(folder, '.git')) ? [folder] : [];
  let entries: string[];
  try {
    entries = readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
  } catch {
    return found;
  }
  for (const name of entries) {
    const path = join(folder, name);
    if (existsSync(join(path, '.git'))) found.push(path);
  }
  return found;
}
