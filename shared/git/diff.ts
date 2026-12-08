export type DiffLineKind = 'context' | 'added' | 'removed' | 'note';

export interface DiffLine {
  readonly kind: DiffLineKind;
  readonly text: string;
  readonly oldNumber: number | null;
  readonly newNumber: number | null;
}

export interface DiffHunk {
  readonly header: string;
  readonly lines: readonly DiffLine[];
}

export interface ParsedDiff {
  readonly binary: boolean;
  readonly hunks: readonly DiffHunk[];
  readonly additions: number;
  readonly deletions: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Lê a saída de `git diff` de um único arquivo. */
export function parseUnifiedDiff(patch: string): ParsedDiff {
  const hunks: DiffHunk[] = [];
  let current: { header: string; lines: DiffLine[] } | null = null;
  let oldNumber = 0;
  let newNumber = 0;
  let additions = 0;
  let deletions = 0;
  let binary = false;

  for (const raw of patch.split('\n')) {
    const header = HUNK_HEADER.exec(raw);
    if (header) {
      current = { header: raw, lines: [] };
      hunks.push(current);
      oldNumber = Number(header[1]);
      newNumber = Number(header[2]);
      continue;
    }
    if (!current) {
      if (raw.startsWith('Binary files ')) binary = true;
      continue;
    }
    const text = raw.slice(1);
    switch (raw[0]) {
      case '+':
        current.lines.push({ kind: 'added', text, oldNumber: null, newNumber: newNumber++ });
        additions++;
        break;
      case '-':
        current.lines.push({ kind: 'removed', text, oldNumber: oldNumber++, newNumber: null });
        deletions++;
        break;
      case ' ':
        current.lines.push({
          kind: 'context',
          text,
          oldNumber: oldNumber++,
          newNumber: newNumber++,
        });
        break;
      case '\\':
        current.lines.push({ kind: 'note', text: raw, oldNumber: null, newNumber: null });
        break;
    }
  }
  return { binary, hunks, additions, deletions };
}
