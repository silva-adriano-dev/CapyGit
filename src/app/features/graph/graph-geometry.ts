import type { GraphRow } from '../../../../shared/git/graph';

export const ROW_HEIGHT = 34;
export const LANE_WIDTH = 24;
export const GRAPH_PADDING = 10;
export const AVATAR_RADIUS = 11;
const MERGE_RADIUS = 5;
const CORNER_RADIUS = 10;
const LANE_COLORS = 8;

export interface GraphPath {
  readonly d: string;
  readonly color: string;
}

export interface GraphNode {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly color: string;
  readonly isMerge: boolean;
}

export function laneX(lane: number): number {
  return GRAPH_PADDING + lane * LANE_WIDTH + LANE_WIDTH / 2;
}

export function laneColor(color: number): string {
  return `var(--capy-lane-${(color % LANE_COLORS) + 1})`;
}

export function graphWidth(lanes: number): number {
  return GRAPH_PADDING * 2 + Math.max(lanes, 1) * LANE_WIDTH;
}

/** Ramo que desce da lane `lane` e dobra em cotovelo para entrar no nó pela lateral. */
function elbowInto(lane: number, column: number, middle: number): string {
  const x = laneX(lane);
  const nodeX = laneX(column);
  if (x === nodeX) return `M${x} 0V${middle}`;
  const direction = Math.sign(nodeX - x);
  return (
    `M${x} 0V${middle - CORNER_RADIUS}` +
    `Q${x} ${middle} ${x + direction * CORNER_RADIUS} ${middle}H${nodeX}`
  );
}

/** Ramo que sai do nó pela lateral e dobra em cotovelo para descer pela lane `lane`. */
function elbowOut(column: number, lane: number, middle: number): string {
  const x = laneX(lane);
  const nodeX = laneX(column);
  if (x === nodeX) return `M${x} ${middle}V${ROW_HEIGHT}`;
  const direction = Math.sign(x - nodeX);
  return (
    `M${nodeX} ${middle}H${x - direction * CORNER_RADIUS}` +
    `Q${x} ${middle} ${x} ${middle + CORNER_RADIUS}V${ROW_HEIGHT}`
  );
}

/** Ramo que desce do nó e faz a curva até uma lane que já continua para baixo. */
function curveJoin(column: number, lane: number, middle: number): string {
  const x = laneX(lane);
  const nodeX = laneX(column);
  return `M${nodeX} ${middle}C${nodeX} ${ROW_HEIGHT} ${x} ${middle} ${x} ${ROW_HEIGHT}`;
}

/** Converte uma linha calculada por `computeGraph` em traços e no nó do commit. */
export function rowGeometry(row: GraphRow): { paths: GraphPath[]; node: GraphNode } {
  const middle = ROW_HEIGHT / 2;
  const paths: GraphPath[] = [
    ...row.through.map((lane) => ({
      d: `M${laneX(lane)} 0V${ROW_HEIGHT}`,
      color: laneColor(row.colorsAbove[lane]),
    })),
    ...row.into.map((lane) => ({
      d: elbowInto(lane, row.column, middle),
      color: laneColor(row.colorsAbove[lane]),
    })),
    // O ramo que termina numa lane vizinha mantém a própria cor até encontrá-la.
    ...row.out.map((lane) =>
      row.through.includes(lane)
        ? { d: curveJoin(row.column, lane, middle), color: laneColor(row.color) }
        : { d: elbowOut(row.column, lane, middle), color: laneColor(row.colorsBelow[lane]) },
    ),
  ];
  const node = {
    cx: laneX(row.column),
    cy: middle,
    r: row.isMerge ? MERGE_RADIUS : AVATAR_RADIUS,
    color: laneColor(row.color),
    isMerge: row.isMerge,
  };
  return { paths, node };
}
