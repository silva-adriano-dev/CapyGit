import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { GraphRow } from '../../../../shared/git/graph';
import { laneColor, laneX, ROW_HEIGHT, rowGeometry } from './graph-geometry';

/** Desenha o trecho do gráfico correspondente a uma linha (commit ou WIP). */
@Component({
  selector: 'app-graph-cell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  styles: `
    :host {
      display: block;
      height: 100%;
    }

    svg {
      display: block;
      overflow: visible;
    }

    path {
      fill: none;
      stroke-width: 2;
    }
  `,
  template: `
    <svg [attr.width]="width()" [attr.height]="height">
      @if (row(); as row) {
        @let geometry = geometryOf(row);
        @for (path of geometry.paths; track $index) {
          <svg:path [attr.d]="path.d" [style.stroke]="path.color" />
        }
        <svg:circle
          [attr.cx]="geometry.node.cx"
          [attr.cy]="geometry.node.cy"
          [attr.r]="geometry.node.r"
          [style.stroke]="geometry.node.color"
          [style.fill]="geometry.node.hollow ? 'var(--capy-surface)' : geometry.node.color"
          stroke-width="2"
        />
      } @else {
        <!-- WIP: nó tracejado na coluna do HEAD, ligado ao commit de baixo quando ele é o primeiro. -->
        @if (wipLinksDown()) {
          <svg:path
            [attr.d]="'M' + wipX() + ' ' + height / 2 + 'V' + height"
            [style.stroke]="wipColor()"
            stroke-dasharray="3 3"
          />
        }
        <svg:circle
          [attr.cx]="wipX()"
          [attr.cy]="height / 2"
          r="5"
          [style.stroke]="wipColor()"
          style="fill: var(--capy-surface)"
          stroke-width="2"
          stroke-dasharray="3 2"
        />
      }
    </svg>
  `,
})
export class GraphCell {
  readonly row = input<GraphRow | null>(null);
  readonly width = input.required<number>();
  readonly wipColumn = input(0);
  readonly wipLinksDown = input(false);

  protected readonly height = ROW_HEIGHT;
  protected readonly geometryOf = rowGeometry;
  protected readonly wipX = computed(() => laneX(this.wipColumn()));
  protected readonly wipColor = computed(() => laneColor(this.wipColumn()));
}
