import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { RecentRepo } from '../../../shared/types';

/**
 * Repositórios abertos recentemente (R5), guardados num JSON na pasta de dados do app. Não há
 * limite: só saem da lista quando a pessoa remove.
 */
export class RecentRepos {
  constructor(private readonly file: string) {}

  list(): RecentRepo[] {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      return Array.isArray(parsed) ? parsed.filter(isRecentRepo) : [];
    } catch {
      return [];
    }
  }

  touch(path: string): RecentRepo[] {
    const entry: RecentRepo = { path, name: basename(path), openedAt: Date.now() };
    return this.save([entry, ...this.list().filter((repo) => repo.path !== path)]);
  }

  /** Inclui no fim da lista (importação), sem mudar a ordem dos que já estão. */
  add(path: string): RecentRepo[] {
    const list = this.list();
    if (list.some((repo) => repo.path === path)) return list;
    return this.save([...list, { path, name: basename(path), openedAt: Date.now() }]);
  }

  forget(path: string): RecentRepo[] {
    return this.save(this.list().filter((repo) => repo.path !== path));
  }

  private save(repos: RecentRepo[]): RecentRepo[] {
    writeFileSync(this.file, JSON.stringify(repos, null, 2));
    return repos;
  }
}

function isRecentRepo(value: unknown): value is RecentRepo {
  const repo = value as RecentRepo;
  return (
    typeof repo?.path === 'string' &&
    typeof repo.name === 'string' &&
    typeof repo.openedAt === 'number'
  );
}
