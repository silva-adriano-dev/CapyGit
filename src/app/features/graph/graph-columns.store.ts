import { computed, Injectable, signal } from '@angular/core';
import { preferences } from '../../core/preferences/preferences';

export type GraphColumnId = 'refs' | 'graph' | 'message' | 'author' | 'date';

interface ColumnLimits {
  /** `null`: a largura é calculada (o gráfico acompanha o número de faixas). */
  readonly initial: number | null;
  readonly min: number;
  readonly max: number;
}

export const GRAPH_COLUMNS: Readonly<Record<GraphColumnId, ColumnLimits>> = {
  refs: { initial: 180, min: 60, max: 700 },
  graph: { initial: null, min: 40, max: 700 },
  // A mensagem ocupa o que sobrar; a largura dela é o mínimo antes de aparecer a rolagem lateral.
  message: { initial: 160, min: 120, max: 1600 },
  author: { initial: 160, min: 60, max: 500 },
  date: { initial: 110, min: 60, max: 300 },
};

const STORAGE_KEY = 'capygit.colunas';

type Widths = Partial<Record<GraphColumnId, number>>;

/** Larguras das colunas da árvore de commits, ajustadas arrastando o cabeçalho e lembradas. */
@Injectable({ providedIn: 'root' })
export class GraphColumnsStore {
  private readonly custom = signal<Widths>(readSaved());

  readonly widths = this.custom.asReadonly();

  width(id: GraphColumnId): number | null {
    return this.custom()[id] ?? GRAPH_COLUMNS[id].initial;
  }

  readonly refs = computed(() => this.width('refs')!);
  readonly message = computed(() => this.width('message')!);
  readonly author = computed(() => this.width('author')!);
  readonly date = computed(() => this.width('date')!);
  readonly graph = computed(() => this.custom().graph ?? null);

  resize(id: GraphColumnId, width: number): void {
    const { min, max } = GRAPH_COLUMNS[id];
    const value = Math.round(Math.min(max, Math.max(min, width)));
    this.custom.update((widths) => ({ ...widths, [id]: value }));
    this.save();
  }

  /** Volta a coluna à largura padrão (duplo clique na divisória). */
  reset(id: GraphColumnId): void {
    this.custom.update((widths) => {
      const rest = { ...widths };
      delete rest[id];
      return rest;
    });
    this.save();
  }

  private save(): void {
    try {
      preferences.set(STORAGE_KEY, JSON.stringify(this.custom()));
    } catch {
      // Sem armazenamento: as larguras valem só até fechar o app.
    }
  }
}

function readSaved(): Widths {
  try {
    const saved = JSON.parse(preferences.get(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    const widths: Widths = {};
    for (const id of Object.keys(GRAPH_COLUMNS) as GraphColumnId[]) {
      const value = saved[id];
      const { min, max } = GRAPH_COLUMNS[id];
      if (typeof value === 'number' && value >= min && value <= max) widths[id] = value;
    }
    return widths;
  } catch {
    return {};
  }
}
