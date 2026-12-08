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
  /** A coluna 0 está reservada para o HEAD, que ainda não apareceu (fica abaixo desta linha). */
  readonly headPending: boolean;
  /** Cor do ramo do commit. Cada ramo recebe a sua, mesmo que reaproveite uma coluna livre. */
  readonly color: number;
  /** Cor de cada lane na metade de cima da linha (índice = lane). */
  readonly colorsAbove: readonly number[];
  /** Cor de cada lane na metade de baixo da linha (índice = lane). */
  readonly colorsBelow: readonly number[];
}

interface Lane {
  readonly sha: string;
  readonly color: number;
}

type Lanes = (Lane | null)[];

/**
 * Atribui lanes aos commits (em ordem topológica, filhos antes dos pais), como no plano §6.2:
 * cada lane guarda o hash esperado; o primeiro pai herda a coluna do commit, os demais
 * reutilizam a lane de quem já os espera ou ocupam a primeira livre (nunca a do próprio commit).
 */
export function computeGraph(
  commits: readonly GraphCommit[],
  headSha: string | null = null,
): GraphRow[] {
  let nextColor = 0;
  // A coluna 0 fica reservada para o HEAD: a branch atual desce sempre pela esquerda.
  let lanes: Lanes =
    headSha && commits.some((commit) => commit.sha === headSha)
      ? [{ sha: headSha, color: nextColor++ }]
      : [];
  const rows: GraphRow[] = [];
  let headJoined = false;

  for (const commit of commits) {
    const incoming = lanes;
    const shaAt = (lane: number) => incoming[lane]?.sha ?? null;
    let column = incoming.findIndex((lane) => lane?.sha === commit.sha);
    const color = incoming[column]?.color ?? nextColor++;
    if (column === -1) column = firstFree(incoming);

    const into = incoming.flatMap((lane, index) => (lane?.sha === commit.sha ? [index] : []));
    const next: Lanes = incoming.map((lane) => (lane?.sha === commit.sha ? null : lane));
    const out: number[] = [];

    commit.parents.forEach((parent, index) => {
      const existing = next.findIndex((lane) => lane?.sha === parent);
      // O primeiro pai segue na mesma coluna; se uma lane mais à esquerda já o espera,
      // o ramo termina nela em vez de descer em paralelo até o pai.
      if (index === 0) {
        if (existing !== -1 && existing < column) {
          out.push(existing);
          return;
        }
        setLane(next, column, { sha: parent, color });
        out.push(column);
        return;
      }
      if (existing !== -1) {
        out.push(existing);
      } else {
        const lane = firstFree(next, column);
        setLane(next, lane, { sha: parent, color: nextColor++ });
        out.push(lane);
      }
    });

    // Até alguma branch desaguar no HEAD, a coluna 0 só está reservada: nada passa por ela.
    const headPending =
      !headJoined && headSha !== null && shaAt(0) === headSha && commit.sha !== headSha;
    if (headPending && out.includes(0)) headJoined = true;
    const through = incoming.flatMap((lane, index) =>
      lane !== null &&
      lane.sha !== commit.sha &&
      next[index]?.sha === lane.sha &&
      !(headPending && index === 0)
        ? [index]
        : [],
    );

    lanes = trimTrailingNulls(next);
    const width = Math.max(
      column + 1,
      incoming.length,
      lanes.length,
      ...out.map((lane) => lane + 1),
    );
    rows.push({
      column,
      through,
      into,
      out,
      width,
      isMerge: commit.parents.length > 1,
      headPending,
      color,
      colorsAbove: incoming.map((lane) => lane?.color ?? color),
      colorsBelow: next.map((lane) => lane?.color ?? color),
    });
  }
  return rows;
}

function firstFree(lanes: Lanes, skip = -1): number {
  for (let lane = 0; lane < lanes.length; lane++) {
    if (lanes[lane] === null && lane !== skip) return lane;
  }
  return Math.max(lanes.length, skip + 1);
}

function setLane(lanes: Lanes, index: number, lane: Lane): void {
  while (lanes.length <= index) lanes.push(null);
  lanes[index] = lane;
}

function trimTrailingNulls(lanes: Lanes): Lanes {
  let end = lanes.length;
  while (end > 0 && lanes[end - 1] === null) end--;
  return lanes.slice(0, end);
}
