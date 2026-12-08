import { TestBed } from '@angular/core/testing';
import { PANEL_LIMITS, PanelLayoutStore } from '../panel-layout.store';
import { ResizeHandle } from './resize-handle';

function render(direction: 1 | -1) {
  const fixture = TestBed.createComponent(ResizeHandle);
  fixture.componentRef.setInput('panel', 'details');
  fixture.componentRef.setInput('orientation', 'vertical');
  fixture.componentRef.setInput('direction', direction);
  fixture.componentRef.setInput('label', 'Redimensionar');
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('ResizeHandle', () => {
  beforeEach(() => localStorage.clear());

  it('é um separador acessível com o tamanho atual', () => {
    const handle = render(-1);

    expect(handle.getAttribute('role')).toBe('separator');
    expect(handle.getAttribute('aria-valuenow')).toBe(String(PANEL_LIMITS.details.initial));
  });

  it('redimensiona pelo teclado no sentido do painel', () => {
    const handle = render(-1);
    const layout = TestBed.inject(PanelLayoutStore);

    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));

    expect(layout.details()).toBe(PANEL_LIMITS.details.initial + 16);
  });
});
