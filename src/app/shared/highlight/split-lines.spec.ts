import { describe, expect, it } from 'vitest';
import { languageFor } from './languages';
import { escapeHtml, splitHighlightedLines } from './split-lines';

describe('splitHighlightedLines', () => {
  it('fecha e reabre spans que atravessam linhas', () => {
    const html = 'a <span class="c">/* x\ny */</span> b\nc';
    expect(splitHighlightedLines(html)).toEqual([
      'a <span class="c">/* x</span>',
      '<span class="c">y */</span> b',
      'c',
    ]);
  });

  it('mantém spans aninhados e linhas vazias', () => {
    const html = '<span class="a"><span class="b">1\n\n2</span></span>';
    expect(splitHighlightedLines(html)).toEqual([
      '<span class="a"><span class="b">1</span></span>',
      '<span class="a"><span class="b"></span></span>',
      '<span class="a"><span class="b">2</span></span>',
    ]);
  });

  it('escapa HTML do texto puro', () => {
    expect(escapeHtml('<a & b>')).toBe('&lt;a &amp; b&gt;');
  });
});

describe('languageFor', () => {
  it('reconhece pela extensão e pelo nome', () => {
    expect(languageFor('src/app/x.component.ts')).toBe('typescript');
    expect(languageFor('lib/main.dart')).toBe('dart');
    expect(languageFor('Dockerfile')).toBe('dockerfile');
    expect(languageFor('LICENSE')).toBeNull();
  });
});
