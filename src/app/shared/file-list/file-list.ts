import { CdkContextMenuTrigger } from '@angular/cdk/menu';
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output, type TemplateRef } from '@angular/core';
import type { FileChange } from '../../../../shared/types';
import { splitPath, STATUS_LABEL, STATUS_LETTER } from '../format/format';

/**
 * Lista de arquivos alterados; `actionTemplate` vira os botões de cada linha e `contextMenu`,
 * o menu do clique direito.
 */
@Component({
  selector: 'app-file-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      position: relative;

      &:hover .file-list__actions,
      &:focus-within .file-list__actions {
        opacity: 1;
      }
    }

    .file-list__actions {
      position: absolute;
      top: 1px;
      right: 4px;
      display: flex;
      gap: 2px;
      padding-left: 12px;
      background: linear-gradient(90deg, transparent, var(--capy-surface) 12px);
      opacity: 0;
    }
  `,
  template: `
    <ul>
      @for (file of files(); track file.path) {
        @let parts = split(file.path);
        <li>
          <button
            type="button"
            class="file-row"
            [attr.aria-current]="file.path === activePath()"
            [title]="file.path + ' — ' + labels[file.status]"
            [cdkContextMenuTriggerFor]="contextMenu()"
            [cdkContextMenuTriggerData]="{ $implicit: file }"
            (click)="opened.emit(file)"
          >
            <span class="status-letter" [class]="'status-letter--' + file.status">{{
              letters[file.status]
            }}</span>
            <span class="file-row__name">{{ parts.name }}</span>
            <span class="file-row__dir">{{ parts.dir }}</span>
          </button>
          @if (actionTemplate()) {
            <span class="file-list__actions">
              <ng-container *ngTemplateOutlet="actionTemplate()!; context: { $implicit: file }" />
            </span>
          }
        </li>
      }
    </ul>
  `,
  imports: [NgTemplateOutlet, CdkContextMenuTrigger],
})
export class FileList {
  readonly files = input.required<readonly FileChange[]>();
  readonly activePath = input<string | null>(null);
  readonly actionTemplate = input<TemplateRef<{ $implicit: FileChange }> | null>(null);
  /** Menu do clique direito em cada arquivo (recebe o arquivo como `$implicit`). */
  readonly contextMenu = input<TemplateRef<{ $implicit: FileChange }> | null>(null);
  readonly opened = output<FileChange>();

  protected readonly letters = STATUS_LETTER;
  protected readonly labels = STATUS_LABEL;
  protected readonly split = splitPath;
}
