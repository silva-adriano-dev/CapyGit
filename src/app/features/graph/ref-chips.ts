import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { RefLabel } from '../../../../shared/types';
import { GitActions } from '../../core/state/git-actions';
import { BranchDragService, DraggedBranch } from '../branch-drag/branch-drag.service';
import { Icon } from '../../shared/icon/icon';
import { IconName } from '../../shared/icon/icons';

const MAX_VISIBLE = 2;
const ICON: Readonly<Record<RefLabel['type'], IconName>> = {
  local: 'branch',
  remote: 'cloud',
  tag: 'tag',
  head: 'commit',
};

/** Rótulos de branch/tag de um commit (G3). Duplo clique faz checkout (B3). */
@Component({
  selector: 'app-ref-chips',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      gap: 4px;
      min-width: 0;
      overflow: hidden;
    }

    .more {
      flex: none;
      color: var(--capy-text-faint);
      font-size: 11px;
    }
  `,
  template: `
    @for (ref of visible(); track ref.type + ref.name) {
      <span
        class="ref-chip"
        [class.ref-chip--head]="ref.isHead"
        [class.ref-chip--tag]="ref.type === 'tag'"
        [class.ref-chip--drop]="drag.hovered() === ref.name && ref.type === 'local'"
        [title]="titleOf(ref)"
        [attr.data-ref-name]="ref.name"
        [attr.data-ref-type]="ref.type"
        (dblclick)="checkout(ref, $event)"
        [attr.draggable]="isBranch(ref) ? 'true' : null"
        (dragstart)="isBranch(ref) && drag.start($event, dragged(ref))"
        (dragend)="drag.end()"
        (dragover)="isBranch(ref) && drag.over($event, dragged(ref))"
        (dragleave)="isBranch(ref) && drag.leave(dragged(ref))"
        (drop)="isBranch(ref) && drag.dropOn($event, dragged(ref))"
      >
        @if (ref.isHead) {
          <app-icon name="check" [size]="11" [strokeWidth]="3" />
        } @else {
          <app-icon [name]="icons[ref.type]" [size]="11" />
        }
        <span>{{ ref.name }}</span>
      </span>
    }
    @if (hidden().length) {
      <span class="more" [title]="hiddenTitle()">+{{ hidden().length }}</span>
    }
  `,
})
export class RefChips {
  readonly refs = input.required<readonly RefLabel[]>();
  readonly sha = input.required<string>();

  private readonly actions = inject(GitActions);
  protected readonly drag = inject(BranchDragService);

  protected isBranch(ref: RefLabel): boolean {
    return ref.type === 'local' || ref.type === 'remote';
  }

  protected dragged(ref: RefLabel): DraggedBranch {
    return { name: ref.name, kind: ref.type === 'local' ? 'local' : 'remote', sha: this.sha() };
  }
  protected readonly icons = ICON;

  /** HEAD e branches locais primeiro: são as mais úteis de ver. */
  private readonly sorted = computed(() =>
    [...this.refs()].filter((ref) => ref.type !== 'head').sort((a, b) => rank(a) - rank(b)),
  );
  protected readonly visible = computed(() => this.sorted().slice(0, MAX_VISIBLE));
  protected readonly hidden = computed(() => this.sorted().slice(MAX_VISIBLE));
  protected readonly hiddenTitle = computed(() =>
    this.hidden()
      .map((ref) => ref.name)
      .join('\n'),
  );

  protected titleOf(ref: RefLabel): string {
    const kind =
      ref.type === 'tag' ? 'Tag' : ref.type === 'remote' ? 'Branch remota' : 'Branch local';
    return `${kind}: ${ref.name}${ref.type === 'tag' ? '' : ' — duplo clique para checkout'}`;
  }

  protected checkout(ref: RefLabel, event: MouseEvent): void {
    event.stopPropagation();
    if (ref.type === 'local' && !ref.isHead) void this.actions.checkout(ref.name, 'local');
    if (ref.type === 'remote') void this.actions.checkout(ref.name, 'remote');
  }
}

function rank(ref: RefLabel): number {
  if (ref.isHead) return 0;
  return { local: 1, remote: 2, tag: 3, head: 4 }[ref.type];
}
