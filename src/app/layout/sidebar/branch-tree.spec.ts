import { describe, expect, it } from 'vitest';
import { branchTreeRows, BranchTreeRow } from './branch-tree';

const names = ['main', 'feature/login', 'feature/tema', 'fix/header', 'feature/auth/token'];

function describeRows(rows: BranchTreeRow<string>[]): string[] {
  return rows.map((row) =>
    row.kind === 'folder'
      ? `${'  '.repeat(row.depth)}[${row.name} ${row.count}]`
      : `${'  '.repeat(row.depth)}${row.label}`,
  );
}

describe('branchTreeRows', () => {
  it('mostra as branches soltas antes das pastas fechadas', () => {
    const rows = branchTreeRows(names, { nameOf: (name) => name, isOpen: () => false });

    expect(describeRows(rows)).toEqual(['main', '[feature 3]', '[fix 1]']);
  });

  it('abre só as pastas pedidas, inclusive subpastas', () => {
    const open = new Set(['feature', 'feature/auth']);
    const rows = branchTreeRows(names, { nameOf: (name) => name, isOpen: (p) => open.has(p) });

    expect(describeRows(rows)).toEqual([
      'main',
      '[feature 3]',
      '  login',
      '  tema',
      '  [auth 1]',
      '    token',
      '[fix 1]',
    ]);
  });

  it('marca a pasta que contém a branch atual', () => {
    const rows = branchTreeRows(names, {
      nameOf: (name) => name,
      isCurrent: (name) => name === 'feature/tema',
      isOpen: () => false,
    });

    expect(rows[1]).toMatchObject({ kind: 'folder', name: 'feature', containsCurrent: true });
    expect(rows[2]).toMatchObject({ kind: 'folder', name: 'fix', containsCurrent: false });
  });
});
