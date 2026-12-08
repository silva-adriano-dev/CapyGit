import { TestBed } from '@angular/core/testing';
import { ThemeService } from './theme.service';

describe('ThemeService', () => {
  beforeEach(() => localStorage.clear());

  it('começa no escuro e alterna escuro → claro → sistema → escuro', () => {
    const theme = TestBed.inject(ThemeService);
    const visited = [theme.preference()];
    for (let i = 0; i < 3; i++) {
      theme.cycle();
      visited.push(theme.preference());
    }

    expect(visited).toEqual(['dark', 'light', 'system', 'dark']);
  });

  it('aplica o color-scheme no documento e guarda a escolha', () => {
    const theme = TestBed.inject(ThemeService);

    theme.set('light');
    TestBed.tick();

    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(localStorage.getItem('capygit.theme')).toBe('light');
  });
});
