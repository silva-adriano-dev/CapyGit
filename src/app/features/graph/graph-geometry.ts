import type { GraphRow } from '../../../../shared/git/graph';

export const ROW_HEIGHT = 28;
export const LANE_WIDTH = 14;
export const GRAPH_PADDING = 8;
const LANE_COLORS = 6;
const NODE_RADIUS = 4.5;

export interface GraphPath {
  readonly d: string;
  readonly color: string;
}

export interface GraphNode {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly color: string;
  readonly hollow: boolean;
}

export function laneX(lane: number): number {
  return GRAPH_PADDING + lane * LANE_WIDTH + LANE_WIDTH / 2;
}

export function laneColor(lane: number): string {
  return `var(--capy-lane-${(lane % LANE_COLORS) + 1})`;
}

export function graphWidth(lanes: number): number {
  return GRAPH_PADDING * 2 + Math.max(lanes, 1) * LANE_WIDTH;
}

/** Linha reta se as colunas coincidem; curva suave quando o ramo muda de coluna. */
function connector(fromLane: number, fromY: number, toLane: number, toY: number): string {
  const x1 = laneX(fromLane);
  const x2 = laneX(toLane);
  if (x1 === x2) return `M${x1} ${fromY}V${toY}`;
  const middle = (fromY + toY) / 2;
  return `M${x1} ${fromY}C${x1} ${middle} ${x2} ${middle} ${x2} ${toY}`;
}

/** Converte uma linha calculada por `computeGraph` em traços e no nó do commit. */
export function rowGeometry(row: GraphRow): { paths: GraphPath[]; node: GraphNode } {
  const middle = ROW_HEIGHT / 2;
  const paths: GraphPath[] = [
    ...row.through.map((lane) => ({
      d: connector(lane, 0, lane, ROW_HEIGHT),
      color: laneColor(lane),
    })),
    ...row.into.map((lane) => ({
      d: connector(lane, 0, row.column, middle),
      color: laneColor(lane),
    })),
    ...row.out.map((lane) => ({
      d: connector(row.column, middle, lane, ROW_HEIGHT),
      color: laneColor(lane === row.column ? row.column : lane),
    })),
  ];
  const node = {
    cx: laneX(row.column),
    cy: middle,
    r: NODE_RADIUS,
    color: laneColor(row.column),
    hollow: row.isMerge,
  };
  return { paths, node };
}
