/** Trecho igual nos dois lados. */
export interface CommonSegment {
  readonly kind: 'common';
  readonly lines: readonly string[];
}

/** Trecho em conflito: o que cada lado tem no lugar (e a base, quando o Git a escreve). */
export interface ConflictSegment {
  readonly kind: 'conflict';
  readonly index: number;
  readonly ours: readonly string[];
  readonly theirs: readonly string[];
  readonly base: readonly string[] | null;
}

export type Segment = CommonSegment | ConflictSegment;

export interface ParsedConflicts {
  readonly segments: readonly Segment[];
  readonly conflicts: readonly ConflictSegment[];
  /** Texto depois de `<<<<<<<` (ex.: HEAD) e de `>>>>>>>` (ex.: feature/x). */
  readonly oursLabel: string;
  readonly theirsLabel: string;
  readonly endsWithNewline: boolean;
}

export type Side = 'ours' | 'theirs';

/**
 * Linhas escolhidas de cada lado em um conflito, na ordem do arquivo.
 * `null` = ainda não resolvido; os dois conjuntos vazios = nenhuma das versões.
 */
export interface Choice {
  readonly ours: ReadonlySet<number>;
  readonly theirs: ReadonlySet<number>;
  /** Qual lado entra primeiro quando há linhas dos dois. */
  readonly first: Side;
}

const START = /^<{7}(?: (.*))?$/;
const BASE = /^\|{7}(?: .*)?$/;
const MIDDLE = /^={7}$/;
const END = /^>{7}(?: (.*))?$/;

/** Lê os marcadores que o Git deixa no arquivo durante um merge, rebase ou cherry-pick. */
export function parseConflicts(text: string): ParsedConflicts {
  const endsWithNewline = text.endsWith('\n');
  const lines = text.split('\n');
  if (endsWithNewline) lines.pop();

  const segments: Segment[] = [];
  const conflicts: ConflictSegment[] = [];
  let common: string[] = [];
  let oursLabel = '';
  let theirsLabel = '';

  let index = 0;
  while (index < lines.length) {
    const start = START.exec(stripCr(lines[index]));
    const block = start ? readBlock(lines, index + 1) : null;
    if (!start || !block) {
      common.push(lines[index]);
      index++;
      continue;
    }
    if (common.length) segments.push({ kind: 'common', lines: common });
    common = [];
    oursLabel ||= start[1]?.trim() ?? '';
    theirsLabel ||= block.theirsLabel;
    const conflict: ConflictSegment = {
      kind: 'conflict',
      index: conflicts.length,
      ours: block.ours,
      theirs: block.theirs,
      base: block.base,
    };
    segments.push(conflict);
    conflicts.push(conflict);
    index = block.next;
  }
  if (common.length) segments.push({ kind: 'common', lines: common });
  return { segments, conflicts, oursLabel, theirsLabel, endsWithNewline };
}

function readBlock(lines: readonly string[], from: number) {
  const ours: string[] = [];
  const theirs: string[] = [];
  let base: string[] | null = null;
  let part: 'ours' | 'base' | 'theirs' = 'ours';
  for (let index = from; index < lines.length; index++) {
    const line = stripCr(lines[index]);
    if (part !== 'theirs' && BASE.test(line)) {
      part = 'base';
      base = [];
    } else if (part !== 'theirs' && MIDDLE.test(line)) {
      part = 'theirs';
    } else if (part === 'theirs' && END.test(line)) {
      return { ours, theirs, base, theirsLabel: END.exec(line)![1]?.trim() ?? '', next: index + 1 };
    } else if (part === 'ours') ours.push(lines[index]);
    else if (part === 'base') base!.push(lines[index]);
    else theirs.push(lines[index]);
  }
  // Marcador sem fechamento: não é um conflito, é texto comum.
  return null;
}

function stripCr(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

/** Linhas que entram no resultado para um conflito resolvido. */
export function chosenLines(conflict: ConflictSegment, choice: Choice): string[] {
  const pick = (side: Side) => conflict[side].filter((_, index) => choice[side].has(index));
  return choice.first === 'ours'
    ? [...pick('ours'), ...pick('theirs')]
    : [...pick('theirs'), ...pick('ours')];
}

/**
 * Monta o arquivo final. Conflitos ainda sem escolha voltam com os marcadores,
 * para nada se perder se o arquivo for salvo pela metade.
 */
export function buildResult(parsed: ParsedConflicts, choices: ReadonlyMap<number, Choice>): string {
  const out: string[] = [];
  for (const segment of parsed.segments) {
    if (segment.kind === 'common') {
      out.push(...segment.lines);
      continue;
    }
    const choice = choices.get(segment.index);
    if (choice) {
      out.push(...chosenLines(segment, choice));
    } else {
      out.push(`<<<<<<< ${parsed.oursLabel}`.trimEnd(), ...segment.ours);
      if (segment.base) out.push('|||||||', ...segment.base);
      out.push('=======', ...segment.theirs, `>>>>>>> ${parsed.theirsLabel}`.trimEnd());
    }
  }
  const text = out.join('\n');
  return parsed.endsWithNewline && out.length ? text + '\n' : text;
}

export function hasConflictMarkers(text: string): boolean {
  return parseConflicts(text).conflicts.length > 0;
}
