import { Injectable, signal } from '@angular/core';

export type BottomTabId = 'conflicts' | 'history' | 'console';

@Injectable({ providedIn: 'root' })
export class BottomPanelStore {
  readonly active = signal<BottomTabId>('console');

  show(tab: BottomTabId): void {
    this.active.set(tab);
  }
}
