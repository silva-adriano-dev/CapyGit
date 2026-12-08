import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { MAX_HIGHLIGHT_CHARS, SyntaxHighlighter } from '../../shared/highlight/syntax-highlighter';

/**
 * Editor de texto com números de linha, realce de sintaxe, Tab para indentar e Ctrl+S para salvar.
 * O realce fica numa camada por trás do textarea, que tem o texto transparente: o cursor, a seleção
 * e o desfazer continuam sendo os nativos do navegador.
 */
@Component({
  selector: 'app-file-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './file-editor.scss',
  template: `
    <div class="editor__gutter mono" aria-hidden="true" #gutter>
      @for (line of lineNumbers(); track line) {
        <div>{{ line }}</div>
      }
    </div>
    <div class="editor__area">
      @if (highlighted(); as html) {
        <pre
          class="editor__highlight mono"
          aria-hidden="true"
          #layer
        ><code [innerHTML]="html"></code></pre>
      }
      <textarea
        class="editor__text mono"
        [class.editor__text--layered]="!!highlighted()"
        aria-label="Conteúdo do arquivo"
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
        wrap="off"
        [value]="value()"
        (input)="value.set($any($event.target).value)"
        (scroll)="syncScroll($event)"
        (keydown)="onKeydown($event)"
      ></textarea>
    </div>
  `,
})
export class FileEditor {
  readonly value = model.required<string>();
  /** Caminho do arquivo, para descobrir a linguagem. */
  readonly path = input('');
  readonly save = output<void>();

  private readonly highlighter = inject(SyntaxHighlighter);
  private readonly gutter = viewChild.required<ElementRef<HTMLElement>>('gutter');
  private readonly layer = viewChild<ElementRef<HTMLElement>>('layer');
  private readonly indent = computed(() => (/^\t/m.test(this.value()) ? '\t' : '  '));
  protected readonly lineNumbers = computed(() =>
    Array.from({ length: this.value().split('\n').length }, (_, index) => index + 1),
  );
  /**
   * `null` em arquivos grandes demais: aí o texto do textarea volta a aparecer normalmente.
   * O espaço no fim faz a última linha vazia ter altura, como no textarea.
   */
  protected readonly highlighted = computed(() => {
    this.highlighter.ready();
    const value = this.value();
    if (value.length > MAX_HIGHLIGHT_CHARS) return null;
    return this.highlighter.html(value, this.path()) + '\n ';
  });

  protected syncScroll(event: Event): void {
    const textarea = event.target as HTMLTextAreaElement;
    this.gutter().nativeElement.scrollTop = textarea.scrollTop;
    const layer = this.layer()?.nativeElement;
    if (layer) {
      layer.scrollTop = textarea.scrollTop;
      layer.scrollLeft = textarea.scrollLeft;
    }
  }

  protected onKeydown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      this.save.emit();
      return;
    }
    if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const textarea = event.target as HTMLTextAreaElement;
      textarea.setRangeText(this.indent(), textarea.selectionStart, textarea.selectionEnd, 'end');
      this.value.set(textarea.value);
    }
  }
}
