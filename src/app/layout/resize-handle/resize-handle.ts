import { Component, inject, input } from '@angular/core';
import { PANEL_LIMITS, PanelId, PanelLayoutStore } from '../panel-layout.store';

const KEYBOARD_STEP_PX = 16;

/**
 * Divisória arrastável entre painéis. `direction` diz para que lado o painel cresce
 * quando o ponteiro anda no sentido positivo do eixo (direita/baixo = 1, esquerda/cima = -1).
 */
@Component({
  selector: 'app-resize-handle',
  host: {
    role: 'separator',
    tabindex: '0',
    class: 'resize-handle',
    '[class.resize-handle--vertical]': "orientation() === 'vertical'",
    '[attr.aria-orientation]': 'orientation()',
    '[attr.aria-label]': 'label()',
    '[attr.aria-valuenow]': 'layout.size(panel())',
    '[attr.aria-valuemin]': 'limits().min',
    '[attr.aria-valuemax]': 'limits().max',
    '(pointerdown)': 'startDrag($event)',
    '(keydown)': 'resizeWithKeyboard($event)',
  },
  template: '',
  styleUrl: './resize-handle.scss',
})
export class ResizeHandle {
  readonly panel = input.required<PanelId>();
  readonly orientation = input.required<'vertical' | 'horizontal'>();
  readonly direction = input.required<1 | -1>();
  readonly label = input.required<string>();

  protected readonly layout = inject(PanelLayoutStore);
  protected readonly limits = () => PANEL_LIMITS[this.panel()];

  protected startDrag(event: PointerEvent): void {
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const startPosition = this.position(event);
    const startSize = this.layout.size(this.panel());

    const onMove = (move: PointerEvent) => {
      const delta = (this.position(move) - startPosition) * this.direction();
      this.layout.resize(this.panel(), startSize + delta);
    };
    const onEnd = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
  }

  protected resizeWithKeyboard(event: KeyboardEvent): void {
    const keys =
      this.orientation() === 'vertical' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const index = keys.indexOf(event.key);
    if (index === -1) return;
    event.preventDefault();
    const axisDirection = index === 0 ? -1 : 1;
    const current = this.layout.size(this.panel());
    this.layout.resize(this.panel(), current + axisDirection * this.direction() * KEYBOARD_STEP_PX);
  }

  private position(event: PointerEvent): number {
    return this.orientation() === 'vertical' ? event.clientX : event.clientY;
  }
}
