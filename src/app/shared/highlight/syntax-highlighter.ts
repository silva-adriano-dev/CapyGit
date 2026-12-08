import { Injectable, signal } from '@angular/core';
import type { HLJSApi } from 'highlight.js';
import { languageFor } from './languages';
import { escapeHtml, splitHighlightedLines } from './split-lines';

/** Acima disso o realce deixaria a tela lenta: o arquivo aparece sem cores. */
export const MAX_HIGHLIGHT_CHARS = 400_000;
/** Adivinhar a linguagem é caro: só para arquivos pequenos sem extensão conhecida. */
const MAX_AUTO_DETECT_CHARS = 20_000;

/**
 * Realce de sintaxe com highlight.js, carregado sob demanda na primeira vez que um arquivo
 * é aberto. Até carregar (ou quando não há linguagem), devolve o texto só escapado.
 */
@Injectable({ providedIn: 'root' })
export class SyntaxHighlighter {
  private hljs: HLJSApi | null = null;
  private loading: Promise<void> | null = null;
  /** Muda quando a biblioteca termina de carregar, para quem depende dela recalcular. */
  readonly ready = signal(false);

  /** HTML seguro (texto escapado pelo highlight.js) do conteúdo inteiro. */
  html(code: string, path: string): string {
    const hljs = this.hljs ?? this.load();
    if (!hljs || code.length > MAX_HIGHLIGHT_CHARS) return escapeHtml(code);
    const language = languageFor(path);
    if (language && hljs.getLanguage(language))
      return hljs.highlight(code, { language, ignoreIllegals: true }).value;
    if (!language && code.length <= MAX_AUTO_DETECT_CHARS) {
      const auto = hljs.highlightAuto(code);
      // Com pouca confiança, colorir errado é pior que não colorir.
      if (auto.relevance >= 5) return auto.value;
    }
    return escapeHtml(code);
  }

  /** Uma string HTML por linha. */
  lines(code: string, path: string): string[] {
    return splitHighlightedLines(this.html(code, path));
  }

  private load(): null {
    this.loading ??= import('./hljs-bundle').then(({ default: hljs }) => {
      this.hljs = hljs;
      this.ready.set(true);
    });
    return null;
  }
}
