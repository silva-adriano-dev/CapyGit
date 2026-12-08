import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { GraphRow } from '../../../../shared/git/graph';
import { AVATAR_RADIUS, laneColor, laneX, ROW_HEIGHT, rowGeometry } from './graph-geometry';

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
      stroke-linecap: round;
    }

    .ref-link {
      stroke-width: 1.5;
      opacity: 0.85;
    }

    .initials {
      fill: #fff;
      font-size: 8.5px;
      font-weight: 600;
      letter-spacing: 0.02em;
      text-anchor: middle;
      dominant-baseline: central;
      pointer-events: none;
    }
  `,
  template: `
    <svg [attr.width]="width()" [attr.height]="height">
      @if (row(); as row) {
        @let geometry = geometryOf(row);
        @let node = geometry.node;
        @if (hasRefs()) {
          <svg:path
            class="ref-link"
            [attr.d]="'M0 ' + node.cy + 'H' + (node.cx - node.r)"
            [style.stroke]="node.color"
          />
        }
        @if (row.headPending && headLink()) {
          <svg:path
            [attr.d]="'M' + headX + ' 0V' + height"
            [style.stroke]="headColor"
            stroke-dasharray="4 4"
          />
        }
        @for (path of geometry.paths; track $index) {
          <svg:path [attr.d]="path.d" [style.stroke]="path.color" />
        }
        @if (node.isMerge) {
          <svg:circle
            [attr.cx]="node.cx"
            [attr.cy]="node.cy"
            [attr.r]="node.r"
            [style.fill]="node.color"
          />
        } @else {
          <svg:circle
            [attr.cx]="node.cx"
            [attr.cy]="node.cy"
            [attr.r]="node.r"
            [style.fill]="avatarColor()"
            [style.stroke]="node.color"
            stroke-width="2"
          />
          <svg:text class="initials" [attr.x]="node.cx" [attr.y]="node.cy">
            {{ initials() }}
          </svg:text>
        }
      } @else {
        <!-- WIP: nó tracejado na coluna do HEAD, ligado ao commit de baixo quando ele é o primeiro. -->
        @if (wipLinksDown()) {
          <svg:path
            [attr.d]="'M' + wipX() + ' ' + height / 2 + 'V' + height"
            [style.stroke]="wipStroke()"
            stroke-dasharray="4 4"
          />
        }
        <svg:circle
          [attr.cx]="wipX()"
          [attr.cy]="height / 2"
          [attr.r]="wipRadius"
          [style.stroke]="wipStroke()"
          style="fill: var(--capy-bg)"
          stroke-width="2"
          stroke-dasharray="4 3"
        />
      }
    </svg>
  `,
})
export class GraphCell {
  readonly row = input<GraphRow | null>(null);
  readonly width = input.required<number>();
  readonly initials = input('');
  readonly avatarColor = input('var(--capy-surface-3)');
  readonly hasRefs = input(false);
  readonly headLink = input(false);
  readonly wipColumn = input(0);
  readonly wipColor = input(0);
  readonly wipLinksDown = input(false);

  protected readonly height = ROW_HEIGHT;
  protected readonly wipRadius = AVATAR_RADIUS - 2;
  protected readonly headX = laneX(0);
  protected readonly headColor = laneColor(0);
  protected readonly geometryOf = rowGeometry;
  protected readonly wipX = computed(() => laneX(this.wipColumn()));
  protected readonly wipStroke = computed(() => laneColor(this.wipColor()));
}
