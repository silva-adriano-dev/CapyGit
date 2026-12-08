import { describe, expect, it } from 'vitest';
import { computeGraph } from './graph';

const c = (sha: string, ...parents: string[]) => ({ sha, parents });

describe('computeGraph', () => {
  it('histórico linear fica todo na coluna 0', () => {
    const rows = computeGraph([c('c', 'b'), c('b', 'a'), c('a')]);

    expect(rows.map((row) => row.column)).toEqual([0, 0, 0]);
    expect(rows[0]).toMatchObject({ into: [], out: [0], through: [] });
    expect(rows[1]).toMatchObject({ into: [0], out: [0] });
    expect(rows[2]).toMatchObject({ into: [0], out: [] });
  });

  it('merge abre uma lane para o segundo pai e ela converge no ancestral comum', () => {
    // m = merge(b, x); x e b saem de a
    const rows = computeGraph([c('m', 'b', 'x'), c('x', 'a'), c('b', 'a'), c('a')]);

    expect(rows[0]).toMatchObject({ column: 0, out: [0, 1], isMerge: true });
    expect(rows[1]).toMatchObject({ column: 1, through: [0], out: [1] });
    expect(rows[2]).toMatchObject({ column: 0, through: [1], out: [0] });
    expect(rows[3]).toMatchObject({ column: 0, into: [0, 1], out: [] });
  });

  it('duas branches com topos diferentes ocupam colunas separadas', () => {
    const rows = computeGraph([c('f', 'a'), c('m', 'a'), c('a')]);

    expect(rows.map((row) => row.column)).toEqual([0, 1, 0]);
    expect(rows[2].into).toEqual([0, 1]);
  });

  it('reaproveita lanes liberadas em vez de crescer para a direita', () => {
    const rows = computeGraph([c('m', 'b', 'x'), c('x', 'b'), c('b', 'a'), c('y', 'a'), c('a')]);

    expect(rows[3].column).toBe(1);
    expect(Math.max(...rows.map((row) => row.width))).toBe(2);
  });

  it('octopus merge abre uma lane por pai extra', () => {
    const rows = computeGraph([c('o', 'a', 'b', 'd'), c('d'), c('b'), c('a')]);

    expect(rows[0].out).toEqual([0, 1, 2]);
  });
});
