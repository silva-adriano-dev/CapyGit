import { TestBed } from '@angular/core/testing';
import { clampPanelSize, PANEL_LIMITS, PanelLayoutStore } from './panel-layout.store';

describe('PanelLayoutStore', () => {
  beforeEach(() => localStorage.clear());

  it('respeita os limites mínimo e máximo de cada painel', () => {
    expect(clampPanelSize('sidebar', 10)).toBe(PANEL_LIMITS.sidebar.min);
    expect(clampPanelSize('sidebar', 9999)).toBe(PANEL_LIMITS.sidebar.max);
  });

  it('lembra os tamanhos entre sessões', () => {
    TestBed.inject(PanelLayoutStore).resize('bottom', 300);

    TestBed.resetTestingModule();

    expect(TestBed.inject(PanelLayoutStore).bottom()).toBe(300);
  });

  it('ignora tamanhos salvos corrompidos', () => {
    localStorage.setItem('capygit.panels', '{quebrado');

    expect(TestBed.inject(PanelLayoutStore).sidebar()).toBe(PANEL_LIMITS.sidebar.initial);
  });
});
