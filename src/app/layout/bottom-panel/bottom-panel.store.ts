import { Injectable, signal } from '@angular/core';

/**
 * `jenkins:<branch>` e `grafana:<branch>` são abas por branch com jobs do Jenkins; `jenkins`
 * é a aba única quando não há nenhum.
 */
export type BottomTabId =
  | 'conflicts'
  | 'history'
  | 'console'
  | 'terminal'
  | 'jenkins'
  | `jenkins:${string}`
  | `grafana:${string}`;

@Injectable({ providedIn: 'root' })
export class BottomPanelStore {
  readonly active = signal<BottomTabId>('console');
  /** Branch cuja aba do Jenkins deve abrir (e piscar) assim que existir. */
  readonly jenkinsRequest = signal<{ branch: string; since: number } | null>(null);

  show(tab: BottomTabId): void {
    this.active.set(tab);
  }

  /** Abre a aba do Jenkins da branch, se ela tiver uma (depois de checkout ou merge). */
  revealJenkins(branch: string): void {
    this.jenkinsRequest.set({ branch, since: Date.now() });
  }
}
