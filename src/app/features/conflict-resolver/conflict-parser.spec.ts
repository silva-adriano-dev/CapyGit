import { describe, expect, it } from 'vitest';
import { buildResult, chosenLines, parseConflicts, type Choice } from './conflict-parser';

const FILE = [
  'antes',
  '<<<<<<< HEAD',
  'a1',
  'a2',
  '=======',
  'b1',
  '>>>>>>> feature/x',
  'meio',
  '<<<<<<< HEAD',
  'só A',
  '||||||| base',
  'original',
  '=======',
  '>>>>>>> feature/x',
  'depois',
  '',
].join('\n');

const all = (count: number) => new Set(Array.from({ length: count }, (_, i) => i));
const choice = (ours: number[], theirs: number[], first: Choice['first'] = 'ours'): Choice => ({
  ours: new Set(ours),
  theirs: new Set(theirs),
  first,
});

describe('parseConflicts', () => {
  it('separa trechos comuns e conflitos, com rótulos e base', () => {
    const parsed = parseConflicts(FILE);

    expect(parsed.oursLabel).toBe('HEAD');
    expect(parsed.theirsLabel).toBe('feature/x');
    expect(parsed.conflicts).toHaveLength(2);
    expect(parsed.conflicts[0]).toMatchObject({ ours: ['a1', 'a2'], theirs: ['b1'], base: null });
    expect(parsed.conflicts[1]).toMatchObject({ ours: ['só A'], theirs: [], base: ['original'] });
    expect(parsed.segments.map((s) => s.kind)).toEqual([
      'common',
      'conflict',
      'common',
      'conflict',
      'common',
    ]);
  });

  it('marcador sem fechamento é texto comum', () => {
    const parsed = parseConflicts('x\n<<<<<<< HEAD\ny\n');
    expect(parsed.conflicts).toHaveLength(0);
    expect(buildResult(parsed, new Map())).toBe('x\n<<<<<<< HEAD\ny\n');
  });

  it('aceita fim de linha CRLF', () => {
    const parsed = parseConflicts('<<<<<<< HEAD\r\na\r\n=======\r\nb\r\n>>>>>>> outra\r\n');
    expect(parsed.conflicts[0]).toMatchObject({ ours: ['a\r'], theirs: ['b\r'] });
    expect(parsed.theirsLabel).toBe('outra');
  });
});

describe('buildResult', () => {
  it('junta as linhas escolhidas na ordem pedida', () => {
    const parsed = parseConflicts(FILE);
    const choices = new Map<number, Choice>([
      [0, choice([1], [0], 'theirs')],
      [1, choice([0], [])],
    ]);

    expect(buildResult(parsed, choices)).toBe('antes\nb1\na2\nmeio\nsó A\ndepois\n');
  });

  it('conflito sem escolha volta com marcadores; escolha vazia some com o trecho', () => {
    const parsed = parseConflicts(FILE);
    const result = buildResult(parsed, new Map([[1, choice([], [])]]));

    expect(result).toBe(
      'antes\n<<<<<<< HEAD\na1\na2\n=======\nb1\n>>>>>>> feature/x\nmeio\ndepois\n',
    );
    expect(parseConflicts(result).conflicts).toHaveLength(1);
  });

  it('pegar tudo de um lado reproduz aquele lado', () => {
    const parsed = parseConflicts(FILE);
    const lines = chosenLines(parsed.conflicts[0], {
      ours: all(2),
      theirs: new Set(),
      first: 'ours',
    });
    expect(lines).toEqual(['a1', 'a2']);
  });
});
