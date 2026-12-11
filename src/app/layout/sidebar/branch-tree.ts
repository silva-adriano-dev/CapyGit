/** Pasta formada pelo prefixo comum de nomes de branch, como `feature` em `feature/login`. */
export interface BranchFolderRow {
  readonly kind: 'folder';
  /** Caminho completo, usado como chave para lembrar se a pasta está aberta. */
  readonly path: string;
  readonly name: string;
  readonly depth: number;
  readonly open: boolean;
  /** Quantidade de branches dentro da pasta, contando subpastas. */
  readonly count: number;
  readonly containsCurrent: boolean;
}

export interface BranchLeafRow<T> {
  readonly kind: 'branch';
  readonly item: T;
  /** Último segmento do nome, exibido dentro da pasta. */
  readonly label: string;
  readonly depth: number;
}

export type BranchTreeRow<T> = BranchFolderRow | BranchLeafRow<T>;

interface Folder<T> {
  readonly folders: Map<string, Folder<T>>;
  readonly leaves: { readonly item: T; readonly label: string }[];
}

export interface BranchTreeOptions<T> {
  /** Nome relativo usado para montar as pastas (sem o prefixo do remoto, por exemplo). */
  readonly nameOf: (item: T) => string;
  readonly isCurrent?: (item: T) => boolean;
  readonly isOpen: (path: string) => boolean;
}

/**
 * Agrupa as branches em pastas pelos segmentos separados por `/` e devolve as linhas visíveis,
 * já na ordem de exibição: branches soltas (como `main`) antes das pastas, cada grupo em
 * ordem alfabética.
 */
export function branchTreeRows<T>(
  items: readonly T[],
  options: BranchTreeOptions<T>,
): BranchTreeRow<T>[] {
  const root = newFolder<T>();
  for (const item of items) {
    const segments = options.nameOf(item).split('/');
    const label = segments.pop() ?? '';
    let folder = root;
    for (const segment of segments) {
      let child = folder.folders.get(segment);
      if (!child) {
        child = newFolder<T>();
        folder.folders.set(segment, child);
      }
      folder = child;
    }
    folder.leaves.push({ item, label });
  }
  return flatten(root, '', 0, options);
}

function flatten<T>(
  folder: Folder<T>,
  parentPath: string,
  depth: number,
  options: BranchTreeOptions<T>,
): BranchTreeRow<T>[] {
  const rows: BranchTreeRow<T>[] = [];
  for (const leaf of [...folder.leaves].sort((a, b) => a.label.localeCompare(b.label))) {
    rows.push({ kind: 'branch', item: leaf.item, label: leaf.label, depth });
  }
  for (const [name, child] of [...folder.folders].sort(([a], [b]) => a.localeCompare(b))) {
    const path = parentPath ? `${parentPath}/${name}` : name;
    const open = options.isOpen(path);
    const leaves = allLeaves(child);
    rows.push({
      kind: 'folder',
      path,
      name,
      depth,
      open,
      count: leaves.length,
      containsCurrent: leaves.some((leaf) => options.isCurrent?.(leaf) ?? false),
    });
    if (open) rows.push(...flatten(child, path, depth + 1, options));
  }
  return rows;
}

function allLeaves<T>(folder: Folder<T>): T[] {
  return [
    ...folder.leaves.map((leaf) => leaf.item),
    ...[...folder.folders.values()].flatMap(allLeaves),
  ];
}

function newFolder<T>(): Folder<T> {
  return { folders: new Map(), leaves: [] };
}
