import { inject, Injectable, signal } from '@angular/core';
import type { CommandLogEntry } from '../../../../shared/types';
import { CAPYGIT_API } from '../api/capygit-api';

const MAX_ENTRIES = 300;

/** Comandos Git executados pelo app, para o console (X3). */
@Injectable({ providedIn: 'root' })
export class CommandLogStore {
  private readonly state = signal<readonly CommandLogEntry[]>([]);
  readonly entries = this.state.asReadonly();

  constructor() {
    inject(CAPYGIT_API).on('git:command', (entry) =>
      this.state.update((entries) => [...entries, entry].slice(-MAX_ENTRIES)),
    );
  }

  clear(): void {
    this.state.set([]);
  }
}
