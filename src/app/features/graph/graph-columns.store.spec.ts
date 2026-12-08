import { TestBed } from '@angular/core/testing';
import { GRAPH_COLUMNS, GraphColumnsStore } from './graph-columns.store';

describe('GraphColumnsStore', () => {
  beforeEach(() => localStorage.clear());

  it('respeita os limites, lembra as larguras e volta ao padrão', () => {
    const store = TestBed.inject(GraphColumnsStore);
    store.resize('refs', 5000);
    store.resize('graph', 90);
    expect(store.refs()).toBe(GRAPH_COLUMNS.refs.max);
    expect(store.graph()).toBe(90);
    expect(JSON.parse(localStorage.getItem('capygit.colunas')!)).toEqual({
      refs: GRAPH_COLUMNS.refs.max,
      graph: 90,
    });

    store.reset('graph');
    expect(store.graph()).toBeNull();
    expect(store.date()).toBe(110);
  });

  it('ignora valores salvos fora dos limites', () => {
    localStorage.setItem('capygit.colunas', JSON.stringify({ refs: 2, author: 220 }));
    const store = TestBed.inject(GraphColumnsStore);
    expect(store.refs()).toBe(180);
    expect(store.author()).toBe(220);
  });
});
