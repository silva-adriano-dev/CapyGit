import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Só chaves da interface (`capygit.*`) e textos de tamanho razoável. */
const MAX_VALUE = 256 * 1024;

/**
 * Preferências da interface (abas abertas, tema, painéis...) num JSON na pasta comum às duas
 * versões: trocar entre a Electron e a Rust mantém tudo como estava. A versão Rust lê e grava o
 * mesmo arquivo no mesmo formato.
 */
export class PreferencesFile {
  constructor(private readonly file: string) {}

  /** Todas as preferências, ou `null` se o arquivo ainda não existe. */
  load(): Record<string, string> | null {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return Object.fromEntries(
        Object.entries(parsed).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      );
    } catch {
      return null;
    }
  }

  /** Grava uma preferência; `null` apaga. */
  set(key: string, value: string | null): void {
    if (!key.startsWith('capygit.') || key.length > 200) throw new Error('Preferência inválida');
    if (value !== null && value.length > MAX_VALUE) throw new Error('Preferência grande demais');
    const values = this.load() ?? {};
    if (value === null) delete values[key];
    else values[key] = value;
    mkdirSync(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, JSON.stringify(values, null, 2));
    renameSync(temporary, this.file);
  }
}
