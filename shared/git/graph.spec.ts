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
    expect(rows[1]).toMatchObject({ out: [0], through: [0] });
    expect(rows[2].into).toEqual([0]);
  });

  it('reserva a coluna 0 para o HEAD mesmo com commits mais novos em outras branches', () => {
    const rows = computeGraph([c('f', 'a'), c('m', 'a'), c('a')], 'm');

    expect(rows.map((row) => row.column)).toEqual([1, 0, 0]);
    expect(rows[0].out).toEqual([1]);
    expect(rows[2].into).toEqual([0, 1]);
  });

  it('não desenha a coluna reservada do HEAD acima dele, a não ser que uma branch desague nela', () => {
    const rows = computeGraph([c('f', 'a'), c('g', 'm'), c('m', 'a'), c('a')], 'm');

    expect(rows[0]).toMatchObject({ column: 1, headPending: true, through: [] });
    expect(rows[1]).toMatchObject({ column: 2, out: [0], headPending: true });
    expect(rows[2]).toMatchObject({ column: 0, into: [0], headPending: false });
  });

  it('ramos diferentes ganham cores diferentes mesmo reaproveitando a mesma coluna', () => {
    // f sai de m, que é merge de b com x: f e x passam pela coluna 1 em momentos diferentes
    const rows = computeGraph([c('f', 'm'), c('m', 'b', 'x'), c('x', 'b'), c('b')], 'm');

    expect(rows[0].column).toBe(1);
    expect(rows[2].column).toBe(1);
    expect(rows[0].color).not.toBe(rows[2].color);
    expect(rows[1].color).toBe(rows[3].color);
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
