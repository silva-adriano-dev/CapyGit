import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  model,
  output,
  viewChild,
} from '@angular/core';

/** Editor de texto simples com números de linha, Tab para indentar e Ctrl+S para salvar. */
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
    <textarea
      class="editor__text mono"
      aria-label="Conteúdo do arquivo"
      spellcheck="false"
      autocapitalize="off"
      autocomplete="off"
      wrap="off"
      [value]="value()"
      (input)="value.set($any($event.target).value)"
      (scroll)="syncGutter($event)"
      (keydown)="onKeydown($event)"
    ></textarea>
  `,
})
export class FileEditor {
  readonly value = model.required<string>();
  readonly save = output<void>();

  private readonly gutter = viewChild.required<ElementRef<HTMLElement>>('gutter');
  private readonly indent = computed(() => (/^\t/m.test(this.value()) ? '\t' : '  '));
  protected readonly lineNumbers = computed(() =>
    Array.from({ length: this.value().split('\n').length }, (_, index) => index + 1),
  );

  protected syncGutter(event: Event): void {
    this.gutter().nativeElement.scrollTop = (event.target as HTMLTextAreaElement).scrollTop;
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
