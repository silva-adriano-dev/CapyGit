import { Injectable, signal } from '@angular/core';

export interface DraggedBranch {
  /** Nome como o Git entende: `feature/x` ou `origin/feature/x`. */
  readonly name: string;
  readonly kind: 'local' | 'remote';
  readonly sha: string;
}

export interface BranchDrop {
  readonly source: DraggedBranch;
  /** Sempre uma branch local: é ela que recebe o merge, o rebase ou o reset. */
  readonly target: DraggedBranch;
  readonly x: number;
  readonly y: number;
}

const MIME = 'application/x-capygit-branch';

/**
 * Arrastar uma branch (na barra lateral ou nos rótulos da árvore) e soltar sobre uma branch local
 * abre o menu de ações entre as duas: merge, rebase e reset.
 */
@Injectable({ providedIn: 'root' })
export class BranchDragService {
  readonly source = signal<DraggedBranch | null>(null);
  /** Branch sob o ponteiro durante o arrasto, para destacar o alvo. */
  readonly hovered = signal<string | null>(null);
  readonly drop = signal<BranchDrop | null>(null);

  start(event: DragEvent, branch: DraggedBranch): void {
    if (!event.dataTransfer) return;
    event.dataTransfer.setData(MIME, branch.name);
    event.dataTransfer.setData('text/plain', branch.name);
    event.dataTransfer.effectAllowed = 'move';
    this.source.set(branch);
  }

  /** Aceita soltar sobre outra branch local. */
  over(event: DragEvent, target: DraggedBranch): void {
    const source = this.source();
    if (!source || !this.accepts(source, target)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.hovered.set(target.name);
  }

  leave(target: DraggedBranch): void {
    if (this.hovered() === target.name) this.hovered.set(null);
  }

  dropOn(event: DragEvent, target: DraggedBranch): void {
    const source = this.source();
    if (!source || !this.accepts(source, target)) return;
    event.preventDefault();
    this.drop.set({ source, target, x: event.clientX, y: event.clientY });
    this.end();
  }

  end(): void {
    this.source.set(null);
    this.hovered.set(null);
  }

  private accepts(source: DraggedBranch, target: DraggedBranch): boolean {
    return target.kind === 'local' && source.name !== target.name;
  }
}
