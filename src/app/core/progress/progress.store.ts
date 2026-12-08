import { inject, Injectable, signal } from '@angular/core';
import type { OperationProgress } from '../../../../shared/types';
import { CAPYGIT_API } from '../api/capygit-api';

/** Progresso da operação de rede em andamento (clone, fetch, pull, push). */
@Injectable({ providedIn: 'root' })
export class ProgressStore {
  private readonly state = signal<OperationProgress | null>(null);
  readonly current = this.state.asReadonly();

  constructor() {
    inject(CAPYGIT_API).on('op:progress', (progress) =>
      this.state.set(progress.done ? null : progress),
    );
  }
}
