import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Ícone do CapyGit (o mesmo dos instaladores, em `src-tauri/icons/`). */
@Component({
  selector: 'app-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: inline-flex' },
  template: `<img src="logo.png" alt="" [width]="size()" [height]="size()" draggable="false" />`,
})
export class Logo {
  readonly size = input(24);
}
