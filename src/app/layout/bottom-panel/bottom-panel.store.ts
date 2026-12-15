import { Injectable, signal } from '@angular/core';

/** `jenkins:<branch>` é uma aba por branch com jobs; `jenkins` é a aba única sem jobs. */
export type BottomTabId =
  'conflicts' | 'history' | 'console' | 'terminal' | 'jenkins' | `jenkins:${string}`;

@Injectable({ providedIn: 'root' })
export class BottomPanelStore {
  readonly active = signal<BottomTabId>('console');

  show(tab: BottomTabId): void {
    this.active.set(tab);
  }
}
