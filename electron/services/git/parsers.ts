import type {
  Branch,
  Commit,
  FileChange,
  FileStatus,
  RefLabel,
  Remote,
  Stash,
  StatusResult,
  Tag,
} from '../../../shared/types';

export const FIELD = '\x1f';
export const RECORD = '\x1e';

/** Formato do `git log`: hash, pais, autor, e-mail, data, assunto e refs (plano §6.1). */
export const LOG_FORMAT = ['%H', '%P', '%an', '%ae', '%at', '%s', '%D'].join('%x1f') + '%x1e';

export function parseLog(output: string): Commit[] {
  return output
    .split(RECORD)
    .map((record) => record.replace(/^\n/, ''))
    .filter((record) => record.length > 0)
    .map((record) => {
      const [sha, parents, authorName, authorEmail, date, subject, refs] = record.split(FIELD);
      return {
        sha,
        parents: parents ? parents.split(' ') : [],
        authorName,
        authorEmail,
        authorDate: Number(date),
        subject,
        refs: parseDecorations(refs ?? ''),
      };
    });
}

/** Lê `%D` gerado com `--decorate=full`, que traz nomes completos e evita confundir `feature/x` com remoto. */
export function parseDecorations(decorations: string): RefLabel[] {
  const labels: RefLabel[] = [];
  for (const raw of decorations.split(', ').filter(Boolean)) {
    if (raw === 'HEAD') {
      labels.push({ name: 'HEAD', type: 'head' });
    } else if (raw.startsWith('HEAD -> ')) {
      labels.push({ name: raw.slice('HEAD -> refs/heads/'.length), type: 'local', isHead: true });
    } else if (raw.startsWith('tag: refs/tags/')) {
      labels.push({ name: raw.slice('tag: refs/tags/'.length), type: 'tag' });
    } else if (raw.startsWith('refs/heads/')) {
      labels.push({ name: raw.slice('refs/heads/'.length), type: 'local' });
    } else if (raw.startsWith('refs/remotes/')) {
      const name = raw.slice('refs/remotes/'.length);
      if (name.endsWith('/HEAD')) continue;
      labels.push({ name, type: 'remote', remote: name.split('/')[0] });
    }
  }
  return labels;
}

const STATUS_CODE: Readonly<Record<string, FileStatus>> = {
  M: 'modified',
  T: 'typechange',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  U: 'conflicted',
};

/** Lê `git status --porcelain=v2 --branch -z`. */
export function parseStatus(output: string): StatusResult {
  const tokens = output.split('\0');
  let branch: string | null = null;
  let upstream: string | undefined;
  let ahead = 0;
  let behind = 0;
  const staged: FileChange[] = [];
  const unstaged: FileChange[] = [];
  const conflicted: FileChange[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;

    if (token.startsWith('# branch.head ')) {
      const head = token.slice('# branch.head '.length);
      branch = head === '(detached)' ? null : head;
    } else if (token.startsWith('# branch.upstream ')) {
      upstream = token.slice('# branch.upstream '.length);
    } else if (token.startsWith('# branch.ab ')) {
      const [a, b] = token.slice('# branch.ab '.length).split(' ');
      ahead = Number(a);
      behind = Math.abs(Number(b));
    } else if (token.startsWith('1 ') || token.startsWith('2 ')) {
      const renamed = token.startsWith('2 ');
      const fields = splitFields(token, renamed ? 9 : 8);
      const path = fields.rest;
      const oldPath = renamed ? tokens[++i] : undefined;
      const [indexCode, worktreeCode] = fields.parts[1];
      if (indexCode !== '.') staged.push(change(path, indexCode, oldPath));
      if (worktreeCode !== '.') unstaged.push(change(path, worktreeCode));
    } else if (token.startsWith('u ')) {
      conflicted.push({ path: splitFields(token, 10).rest, status: 'conflicted' });
    } else if (token.startsWith('? ')) {
      unstaged.push({ path: token.slice(2), status: 'untracked' });
    }
  }
  return { branch, upstream, ahead, behind, staged, unstaged, conflicted };
}

function change(path: string, code: string, oldPath?: string): FileChange {
  const status = STATUS_CODE[code] ?? 'modified';
  return oldPath ? { path, oldPath, status } : { path, status };
}

/** Separa os `count` primeiros campos por espaço; o restante (o caminho) pode conter espaços. */
function splitFields(token: string, count: number): { parts: string[]; rest: string } {
  const parts: string[] = [];
  let position = 0;
  for (let i = 0; i < count; i++) {
    const next = token.indexOf(' ', position);
    parts.push(token.slice(position, next));
    position = next + 1;
  }
  return { parts, rest: token.slice(position) };
}

/** Lê `git diff --name-status -z` (ou `diff-tree`). */
export function parseNameStatus(output: string): FileChange[] {
  const tokens = output.split('\0').filter((token) => token.length > 0);
  const files: FileChange[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const code = tokens[i][0];
    if (code === 'R' || code === 'C') {
      const oldPath = tokens[++i];
      files.push({ path: tokens[++i], oldPath, status: STATUS_CODE[code] });
    } else {
      files.push({ path: tokens[++i], status: STATUS_CODE[code] ?? 'modified' });
    }
  }
  return files;
}

export const BRANCH_FORMAT = [
  '%(refname)',
  '%(objectname)',
  '%(upstream:short)',
  '%(upstream:track,nobracket)',
  '%(HEAD)',
].join('%00');

export function parseBranches(output: string): Branch[] {
  return output
    .split('\n')
    .filter(Boolean)
    .flatMap((line): Branch[] => {
      const [refname, sha, upstream, track, head] = line.split('\0');
      const isRemote = refname.startsWith('refs/remotes/');
      const name = refname.replace(/^refs\/(heads|remotes)\//, '');
      if (isRemote && name.endsWith('/HEAD')) return [];
      return [
        {
          name,
          isRemote,
          remote: isRemote ? name.split('/')[0] : undefined,
          isCurrent: head === '*',
          sha,
          upstream: upstream || undefined,
          ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
          behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
          upstreamGone: track === 'gone',
        },
      ];
    });
}

export const TAG_FORMAT = ['%(refname:short)', '%(objectname)', '%(*objectname)'].join('%00');

export function parseTags(output: string): Tag[] {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name, sha, peeled] = line.split('\0');
      return { name, sha: peeled || sha };
    });
}

export function parseRemotes(output: string): Remote[] {
  const remotes = new Map<string, { fetchUrl: string; pushUrl: string }>();
  for (const line of output.split('\n').filter(Boolean)) {
    const match = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line);
    if (!match) continue;
    const [, name, url, kind] = match;
    const entry = remotes.get(name) ?? { fetchUrl: '', pushUrl: '' };
    if (kind === 'fetch') entry.fetchUrl = url;
    else entry.pushUrl = url;
    remotes.set(name, entry);
  }
  return [...remotes].map(([name, urls]) => ({ name, ...urls }));
}

export const STASH_FORMAT = ['%gd', '%H', '%gs'].join('%x00');

export function parseStashes(output: string): Stash[] {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [ref, sha, message] = line.split('\0');
      return { index: Number(/\{(\d+)\}/.exec(ref)?.[1] ?? 0), sha, message };
    });
}

/** Extrai a porcentagem das linhas de progresso do Git (ex.: `Receiving objects:  45% (9/20)`). */
export function parseProgress(chunk: string): { label: string; percent: number } | null {
  const lines = chunk.split(/[\r\n]/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = /^(?:remote: )?([A-Za-z ]+):\s+(\d+)%/.exec(lines[i]);
    if (match) return { label: match[1].trim(), percent: Number(match[2]) };
  }
  return null;
}
