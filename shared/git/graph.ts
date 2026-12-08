/** Mínimo de que o algoritmo precisa de cada commit. */
export interface GraphCommit {
  readonly sha: string;
  readonly parents: readonly string[];
}

/** Ligação desenhada na metade de cima (`into`) ou de baixo (`out`) de uma linha do gráfico. */
export interface GraphRow {
  /** Coluna (lane) onde fica o nó do commit. */
  readonly column: number;
  /** Lanes que só atravessam a linha, de cima a baixo, sem tocar no nó. */
  readonly through: readonly number[];
  /** Lanes que chegam de cima e terminam no nó (o próprio ramo e merges convergindo). */
  readonly into: readonly number[];
  /** Lanes que saem do nó para baixo, uma por pai. */
  readonly out: readonly number[];
  /** Quantidade de colunas ocupadas nesta linha. */
  readonly width: number;
  readonly isMerge: boolean;
}

/**
 * Atribui lanes aos commits (em ordem topológica, filhos antes dos pais), como no plano §6.2:
 * cada lane guarda o hash esperado; o primeiro pai herda a coluna do commit, os demais
 * reutilizam a lane de quem já os espera ou ocupam a primeira livre (nunca a do próprio commit).
 */
export function computeGraph(commits: readonly GraphCommit[]): GraphRow[] {
  let lanes: (string | null)[] = [];
  const rows: GraphRow[] = [];

  for (const commit of commits) {
    const incoming = lanes;
    let column = incoming.indexOf(commit.sha);
    if (column === -1) column = firstFree(incoming);

    const into = incoming.flatMap((sha, lane) => (sha === commit.sha ? [lane] : []));
    const next = incoming.map((sha) => (sha === commit.sha ? null : sha));
    const out: number[] = [];

    commit.parents.forEach((parent, index) => {
      // O primeiro pai segue reto na mesma coluna, mesmo que outra lane já o espere:
      // as duas convergem quando o pai aparecer.
      if (index === 0) {
        setLane(next, column, parent);
        out.push(column);
        return;
      }
      const existing = next.indexOf(parent);
      if (existing !== -1) {
        out.push(existing);
      } else {
        const lane = firstFree(next, column);
        setLane(next, lane, parent);
        out.push(lane);
      }
    });

    const through = incoming.flatMap((sha, lane) =>
      sha !== null && sha !== commit.sha && next[lane] === sha ? [lane] : [],
    );

    lanes = trimTrailingNulls(next);
    const width = Math.max(
      column + 1,
      incoming.length,
      lanes.length,
      ...out.map((lane) => lane + 1),
    );
    rows.push({ column, through, into, out, width, isMerge: commit.parents.length > 1 });
  }
  return rows;
}

function firstFree(lanes: readonly (string | null)[], skip = -1): number {
  for (let lane = 0; lane < lanes.length; lane++) {
    if (lanes[lane] === null && lane !== skip) return lane;
  }
  return Math.max(lanes.length, skip + 1);
}

function setLane(lanes: (string | null)[], lane: number, sha: string): void {
  while (lanes.length <= lane) lanes.push(null);
  lanes[lane] = sha;
}

function trimTrailingNulls(lanes: (string | null)[]): (string | null)[] {
  let end = lanes.length;
  while (end > 0 && lanes[end - 1] === null) end--;
  return lanes.slice(0, end);
}
