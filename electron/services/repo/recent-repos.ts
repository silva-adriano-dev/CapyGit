import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { RecentRepo } from '../../../shared/types';

const MAX_RECENT = 12;

/** Repositórios abertos recentemente (R5), guardados num JSON na pasta de dados do app. */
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

  forget(path: string): RecentRepo[] {
    return this.save(this.list().filter((repo) => repo.path !== path));
  }

  private save(repos: RecentRepo[]): RecentRepo[] {
    const trimmed = repos.slice(0, MAX_RECENT);
    writeFileSync(this.file, JSON.stringify(trimmed, null, 2));
    return trimmed;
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
