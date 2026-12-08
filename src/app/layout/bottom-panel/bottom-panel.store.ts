import { Injectable, signal } from '@angular/core';

export type BottomTabId = 'diff' | 'conflicts' | 'history' | 'console';

@Injectable({ providedIn: 'root' })
export class BottomPanelStore {
  readonly active = signal<BottomTabId>('diff');

  show(tab: BottomTabId): void {
    this.active.set(tab);
  }
}
