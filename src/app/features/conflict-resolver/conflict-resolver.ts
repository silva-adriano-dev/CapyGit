import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type { ConflictInfo } from '../../../../shared/types';
import { GitActions } from '../../core/state/git-actions';
import { RepositoryStore } from '../../core/state/repository.store';
import { BottomPanelStore } from '../../layout/bottom-panel/bottom-panel.store';
import { DialogService } from '../../shared/dialog/dialog.service';
import { SyntaxHighlighter } from '../../shared/highlight/syntax-highlighter';
import { Icon } from '../../shared/icon/icon';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import { FileEditor } from '../file-viewer/file-editor';
import {
  buildResult,
  parseConflicts,
  type Choice,
  type ParsedConflicts,
  type Side,
} from './conflict-parser';

/** Linha de um dos lados (A ou B), já com o HTML colorido. */
interface SideRow {
  readonly kind: 'common' | 'conflict' | 'header';
  readonly html: string;
  readonly number: number | null;
  readonly conflict: number | null;
  /** Posição da linha dentro do lado do conflito. */
  readonly line: number | null;
}

interface OutputRow {
  readonly kind: 'common' | 'ours' | 'theirs' | 'pending' | 'order';
  readonly html: string;
  readonly number: number | null;
  readonly conflict: number | null;
}

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'text'; readonly parsed: ParsedConflicts }
  /** Sem marcadores (arquivo apagado de um lado, binário, ou já editado à mão). */
  | { readonly kind: 'whole'; readonly text: string | null };

const MAX_LINES = 20_000;

/**
 * Resolvedor de conflitos: mostra a versão atual (A) e a que está chegando (B) lado a lado,
 * deixa escolher linhas de cada uma e monta o resultado embaixo.
 */
@Component({
  selector: 'app-conflict-resolver',
  imports: [Icon, FileEditor],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './conflict-resolver.scss',
  host: { '(keydown.escape)': 'close()' },
  template: `
    @let path = store.conflictPath() ?? '';
    <header class="resolver__header">
      <button type="button" class="icon-button" title="Voltar à árvore (Esc)" (click)="close()">
        <app-icon name="back" [size]="16" />
      </button>
      <app-icon class="resolver__warning" name="warning" [size]="14" />
      <span class="resolver__path" [title]="path">{{ path }}</span>
      @if (state().kind === 'text') {
        <span class="resolver__progress">
          {{ resolvedCount() }} de {{ conflictCount() }}
          {{ conflictCount() === 1 ? 'conflito resolvido' : 'conflitos resolvidos' }}
        </span>
        <span class="resolver__nav">
          <button
            type="button"
            class="icon-button"
            title="Conflito anterior"
            [disabled]="!conflictCount()"
            (click)="goTo(focused() - 1)"
          >
            <app-icon name="chevron-up" [size]="15" />
          </button>
          <button
            type="button"
            class="icon-button"
            title="Próximo conflito"
            [disabled]="!conflictCount()"
            (click)="goTo(focused() + 1)"
          >
            <app-icon name="chevron-down" [size]="15" />
          </button>
        </span>
      }
      <span class="resolver__spacer"></span>
      @if (state().kind === 'text') {
        <button
          type="button"
          class="button button--small"
          [disabled]="manual() !== null"
          (click)="takeAll('ours')"
        >
          Tudo de A
        </button>
        <button
          type="button"
          class="button button--small"
          [disabled]="manual() !== null"
          (click)="takeAll('theirs')"
        >
          Tudo de B
        </button>
        <button type="button" class="button button--small" [disabled]="!dirty()" (click)="reset()">
          Recomeçar
        </button>
        <button
          type="button"
          class="button button--small button--primary"
          [disabled]="saving() || (!manual() && resolvedCount() < conflictCount())"
          [title]="
            !manual() && resolvedCount() < conflictCount()
              ? 'Escolha as linhas de todos os conflitos (ou edite o resultado)'
              : 'Grava o resultado e marca o arquivo como resolvido'
          "
          (click)="save()"
        >
          <app-icon name="save" [size]="13" /> Salvar e marcar resolvido
        </button>
      }
      <button type="button" class="icon-button" title="Fechar (Esc)" (click)="close()">
        <app-icon name="close" [size]="15" />
      </button>
    </header>

    @switch (state().kind) {
      @case ('loading') {
        <p class="resolver__message">Carregando conflito…</p>
      }
      @case ('whole') {
        <div class="resolver__whole">
          <p>
            Este arquivo não tem marcadores de conflito para escolher linha a linha
            {{ wholeReason() }}. Escolha qual versão inteira fica:
          </p>
          <div class="resolver__whole-actions">
            <button type="button" class="button" (click)="keepSide('ours')">
              Ficar com A · {{ oursName() }}
              {{ info()?.oursExists === false ? '(apagado)' : '' }}
            </button>
            <button type="button" class="button" (click)="keepSide('theirs')">
              Ficar com B · {{ theirsName() }}
              {{ info()?.theirsExists === false ? '(apagado)' : '' }}
            </button>
            @if (wholeText() !== null) {
              <button type="button" class="button button--primary" (click)="markResolved()">
                Manter como está no disco
              </button>
            }
          </div>
        </div>
      }
      @case ('text') {
        <div class="resolver__sides" [class.resolver__sides--frozen]="manual() !== null">
          @for (side of sides; track side) {
            <section class="resolver__pane" [class]="'resolver__pane resolver__pane--' + side">
              <header class="resolver__pane-header">
                <span class="resolver__badge">{{ side === 'ours' ? 'A' : 'B' }}</span>
                <span class="resolver__pane-title">
                  {{ side === 'ours' ? oursName() : theirsName() }}
                </span>
                <span class="resolver__pane-hint">
                  {{ side === 'ours' ? 'versão atual' : 'versão que está chegando' }}
                </span>
              </header>
              <div class="resolver__lines mono" [attr.data-side]="side">
                @for (row of side === 'ours' ? oursRows() : theirsRows(); track $index) {
                  @if (row.kind === 'header') {
                    <label
                      class="resolver__block"
                      [class.resolver__block--focused]="row.conflict === focused()"
                      [attr.data-conflict]="row.conflict"
                    >
                      <input
                        type="checkbox"
                        [checked]="blockState(row.conflict!, side) === 'all'"
                        [disabled]="manual() !== null"
                        [indeterminate]="blockState(row.conflict!, side) === 'some'"
                        (change)="toggleBlock(row.conflict!, side)"
                      />
                      Conflito {{ row.conflict! + 1 }} — pegar o bloco todo
                    </label>
                  } @else {
                    <div
                      class="resolver__line"
                      [class.resolver__line--conflict]="row.kind === 'conflict'"
                      [class.resolver__line--picked]="isPicked(row, side)"
                      [attr.tabindex]="row.kind === 'conflict' ? 0 : null"
                      [attr.role]="row.kind === 'conflict' ? 'checkbox' : null"
                      [attr.aria-checked]="row.kind === 'conflict' ? isPicked(row, side) : null"
                      (click)="row.kind === 'conflict' && toggleLine(row, side, $event)"
                      (keydown.enter)="row.kind === 'conflict' && toggleLine(row, side, $event)"
                      (keydown.space)="
                        row.kind === 'conflict' && toggleLine(row, side, $event);
                        $event.preventDefault()
                      "
                    >
                      <span class="resolver__check">
                        @if (row.kind === 'conflict') {
                          <span class="resolver__box">
                            @if (isPicked(row, side)) {
                              <app-icon name="check" [size]="10" [strokeWidth]="3" />
                            }
                          </span>
                        }
                      </span>
                      <span class="resolver__number">{{ row.number }}</span>
                      <span class="resolver__text" [innerHTML]="row.html"></span>
                    </div>
                  }
                }
              </div>
            </section>
          }
        </div>

        <section class="resolver__output">
          <header class="resolver__pane-header">
            <span class="resolver__badge resolver__badge--output">
              <app-icon name="file" [size]="11" />
            </span>
            <span class="resolver__pane-title">Resultado</span>
            <span class="resolver__pane-hint">
              @if (manual() !== null) {
                editado à mão
              } @else {
                clique nas linhas de A e B (Shift+clique pega várias)
              }
            </span>
            <span class="resolver__spacer"></span>
            @if (manual() === null) {
              <button type="button" class="button button--small" (click)="editManually()">
                <app-icon name="pencil" [size]="12" /> Editar resultado
              </button>
            } @else {
              <button type="button" class="button button--small" (click)="manual.set(null)">
                Voltar às escolhas
              </button>
            }
          </header>
          @if (manual() !== null) {
            <app-file-editor
              [value]="manual()!"
              (valueChange)="manual.set($event)"
              [path]="path"
              (save)="save()"
            />
          } @else {
            <div class="resolver__lines mono" data-side="output">
              @for (row of outputRows(); track $index) {
                @switch (row.kind) {
                  @case ('pending') {
                    <div
                      class="resolver__pending"
                      role="button"
                      tabindex="0"
                      [attr.data-conflict]="row.conflict"
                      (click)="goTo(row.conflict!)"
                      (keydown.enter)="goTo(row.conflict!)"
                    >
                      Conflito {{ row.conflict! + 1 }}: escolha linhas de A e/ou B
                      <button
                        type="button"
                        class="resolver__link"
                        (click)="takeNone(row.conflict!); $event.stopPropagation()"
                      >
                        não usar nenhuma
                      </button>
                    </div>
                  }
                  @case ('order') {
                    <div class="resolver__order" [attr.data-conflict]="row.conflict">
                      Conflito {{ row.conflict! + 1 }}:
                      {{ firstOf(row.conflict!) === 'ours' ? 'A antes de B' : 'B antes de A' }}
                      <button
                        type="button"
                        class="resolver__link"
                        (click)="swapOrder(row.conflict!)"
                      >
                        inverter
                      </button>
                    </div>
                  }
                  @default {
                    <div
                      class="resolver__line"
                      [class.resolver__line--from-ours]="row.kind === 'ours'"
                      [class.resolver__line--from-theirs]="row.kind === 'theirs'"
                    >
                      <span class="resolver__check">
                        @if (row.kind === 'ours' || row.kind === 'theirs') {
                          <span class="resolver__source">{{
                            row.kind === 'ours' ? 'A' : 'B'
                          }}</span>
                        }
                      </span>
                      <span class="resolver__number">{{ row.number }}</span>
                      <span class="resolver__text" [innerHTML]="row.html"></span>
                    </div>
                  }
                }
              }
            </div>
          }
        </section>
      }
    }
  `,
})
export class ConflictResolver {
  protected readonly store = inject(RepositoryStore);
  private readonly actions = inject(GitActions);
  private readonly dialogs = inject(DialogService);
  private readonly highlighter = inject(SyntaxHighlighter);
  private readonly notifications = inject(NotificationsStore);
  private readonly bottomPanel = inject(BottomPanelStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly sides: readonly Side[] = ['ours', 'theirs'];
  protected readonly state = signal<LoadState>({ kind: 'loading' });
  protected readonly info = signal<ConflictInfo | null>(null);
  protected readonly choices = signal<ReadonlyMap<number, Choice>>(new Map());
  /** Texto do resultado quando editado à mão; `null` = montado pelas escolhas. */
  protected readonly manual = signal<string | null>(null);
  protected readonly focused = signal(0);
  protected readonly saving = signal(false);
  private lastClick: { conflict: number; side: Side; line: number } | null = null;

  private readonly parsed = computed(() => {
    const state = this.state();
    return state.kind === 'text' ? state.parsed : null;
  });
  protected readonly conflictCount = computed(() => this.parsed()?.conflicts.length ?? 0);
  protected readonly resolvedCount = computed(() => this.choices().size);
  protected readonly dirty = computed(() => this.choices().size > 0 || this.manual() !== null);
  protected readonly wholeText = computed(() => {
    const state = this.state();
    return state.kind === 'whole' ? state.text : null;
  });

  protected readonly oursName = computed(() => {
    const label = this.parsed()?.oursLabel;
    if (label && label !== 'HEAD') return label;
    return this.store.repo()?.currentBranch ?? 'HEAD';
  });
  protected readonly theirsName = computed(
    () => this.info()?.theirsName ?? (this.parsed()?.theirsLabel || 'recebida'),
  );
  protected readonly wholeReason = computed(() => {
    const info = this.info();
    if (info?.oursExists === false) return `(o arquivo foi apagado em A · ${this.oursName()})`;
    if (info?.theirsExists === false) return `(o arquivo foi apagado em B · ${this.theirsName()})`;
    return this.wholeText() === null ? '(arquivo binário ou grande demais)' : '';
  });

  protected readonly oursRows = computed(() => this.sideRows('ours'));
  protected readonly theirsRows = computed(() => this.sideRows('theirs'));

  protected readonly outputRows = computed<OutputRow[]>(() => {
    const parsed = this.parsed();
    if (!parsed) return [];
    this.highlighter.ready();
    const choices = this.choices();
    const rows: Omit<OutputRow, 'html' | 'number'>[] = [];
    const texts: string[] = [];
    for (const segment of parsed.segments) {
      if (segment.kind === 'common') {
        for (const line of segment.lines) {
          rows.push({ kind: 'common', conflict: null });
          texts.push(line);
        }
        continue;
      }
      const choice = choices.get(segment.index);
      if (!choice) {
        rows.push({ kind: 'pending', conflict: segment.index });
        continue;
      }
      if (choice.ours.size && choice.theirs.size)
        rows.push({ kind: 'order', conflict: segment.index });
      const order: Side[] = choice.first === 'ours' ? ['ours', 'theirs'] : ['theirs', 'ours'];
      for (const side of order)
        segment[side].forEach((line, index) => {
          if (!choice[side].has(index)) return;
          rows.push({ kind: side, conflict: segment.index });
          texts.push(line);
        });
    }
    const html = this.highlighter.lines(texts.join('\n'), this.store.conflictPath() ?? '');
    let textIndex = 0;
    return rows.map((row) => {
      if (row.kind === 'pending' || row.kind === 'order') return { ...row, html: '', number: null };
      const index = textIndex++;
      return { ...row, html: html[index] ?? '', number: index + 1 };
    });
  });

  constructor() {
    this.store.setLeaveGuard(() => this.confirmLeave());
    inject(DestroyRef).onDestroy(() => this.store.setLeaveGuard(null));

    effect(() => {
      const path = this.store.conflictPath();
      if (path) untracked(() => void this.load(path));
    });
  }

  // Escolhas

  protected isPicked(row: SideRow, side: Side): boolean {
    if (row.conflict === null || row.line === null) return false;
    return this.choices().get(row.conflict)?.[side].has(row.line) ?? false;
  }

  protected blockState(conflict: number, side: Side): 'all' | 'some' | 'none' {
    const total = this.parsed()?.conflicts[conflict][side].length ?? 0;
    const picked = this.choices().get(conflict)?.[side].size ?? 0;
    if (!picked) return 'none';
    return picked === total ? 'all' : 'some';
  }

  protected firstOf(conflict: number): Side {
    return this.choices().get(conflict)?.first ?? 'ours';
  }

  /** Clique pega ou solta a linha; Shift+clique aplica o mesmo a todas desde o último clique. */
  protected toggleLine(row: SideRow, side: Side, event: Event): void {
    // Com o resultado editado à mão, as escolhas ficam congeladas para não perder a edição.
    if (row.conflict === null || row.line === null || this.manual() !== null) return;
    const conflict = row.conflict;
    const pick = !this.isPicked(row, side);
    let lines = [row.line];
    const last = this.lastClick;
    if (
      (event as MouseEvent).shiftKey &&
      last &&
      last.conflict === conflict &&
      last.side === side
    ) {
      const [from, to] = [Math.min(last.line, row.line), Math.max(last.line, row.line)];
      lines = Array.from({ length: to - from + 1 }, (_, index) => from + index);
    }
    this.lastClick = { conflict, side, line: row.line };
    this.focused.set(conflict);
    this.update(conflict, side, (set) =>
      lines.forEach((line) => (pick ? set.add(line) : set.delete(line))),
    );
  }

  protected toggleBlock(conflict: number, side: Side): void {
    if (this.manual() !== null) return;
    const all = this.blockState(conflict, side) === 'all';
    const total = this.parsed()?.conflicts[conflict][side].length ?? 0;
    this.focused.set(conflict);
    this.update(conflict, side, (set) => {
      set.clear();
      if (!all) for (let line = 0; line < total; line++) set.add(line);
    });
  }

  protected takeAll(side: Side): void {
    const parsed = this.parsed();
    if (!parsed) return;
    const other: Side = side === 'ours' ? 'theirs' : 'ours';
    this.manual.set(null);
    this.choices.set(
      new Map(
        parsed.conflicts.map((conflict) => [
          conflict.index,
          {
            [side]: new Set(conflict[side].map((_, index) => index)),
            [other]: new Set<number>(),
            first: side,
          } as unknown as Choice,
        ]),
      ),
    );
  }

  /** Resolve o conflito sem nenhuma das versões (o trecho some). */
  protected takeNone(conflict: number): void {
    this.choices.update((choices) =>
      new Map(choices).set(conflict, { ours: new Set(), theirs: new Set(), first: 'ours' }),
    );
  }

  protected swapOrder(conflict: number): void {
    const choice = this.choices().get(conflict);
    if (!choice) return;
    this.choices.update((choices) =>
      new Map(choices).set(conflict, {
        ...choice,
        first: choice.first === 'ours' ? 'theirs' : 'ours',
      }),
    );
  }

  protected async reset(): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: 'Recomeçar a resolução?',
      message: 'As escolhas e edições feitas neste arquivo serão descartadas.',
      confirmLabel: 'Recomeçar',
    });
    if (!confirmed) return;
    this.choices.set(new Map());
    this.manual.set(null);
  }

  protected editManually(): void {
    const parsed = this.parsed();
    if (parsed) this.manual.set(buildResult(parsed, this.choices()));
  }

  protected goTo(index: number): void {
    const count = this.conflictCount();
    if (!count) return;
    const target = (index + count) % count;
    this.focused.set(target);
    queueMicrotask(() =>
      this.host.nativeElement
        .querySelectorAll(`[data-conflict="${target}"]`)
        .forEach((element) => element.scrollIntoView({ block: 'center', behavior: 'smooth' })),
    );
  }

  // Salvar

  protected async save(): Promise<void> {
    const parsed = this.parsed();
    const path = this.store.conflictPath();
    if (!parsed || !path || this.saving()) return;
    const content = this.manual() ?? buildResult(parsed, this.choices());
    if (parseConflicts(content).conflicts.length) {
      const confirmed = await this.dialogs.confirm({
        title: 'Ainda há marcadores de conflito',
        message:
          'O resultado ainda tem <<<<<<< / >>>>>>>. Salvar e marcar como resolvido assim mesmo?',
        confirmLabel: 'Salvar assim mesmo',
      });
      if (!confirmed) return;
    }
    this.saving.set(true);
    const saved = await this.actions.resolveConflict(path, content);
    this.saving.set(false);
    if (saved) this.next(path);
  }

  protected async keepSide(side: Side): Promise<void> {
    const path = this.store.conflictPath();
    const info = this.info();
    if (!path) return;
    const label = side === 'ours' ? `A (${this.oursName()})` : `B (${this.theirsName()})`;
    const deletes = side === 'ours' ? info?.oursExists === false : info?.theirsExists === false;
    if (await this.actions.resolveWithSide(path, side, label, deletes)) this.next(path);
  }

  protected async markResolved(): Promise<void> {
    const path = this.store.conflictPath();
    if (path && (await this.actions.stage([{ path, status: 'conflicted' }]))) this.next(path);
  }

  /** Depois de resolver, abre o próximo arquivo em conflito ou volta para a árvore. */
  private next(resolved: string): void {
    this.choices.set(new Map());
    this.manual.set(null);
    const remaining = (this.store.status()?.conflicted ?? []).filter(
      (file) => file.path !== resolved,
    );
    if (remaining.length) {
      void this.store.openConflict(remaining[0].path);
      return;
    }
    void this.store.closeDiff();
    this.bottomPanel.show('conflicts');
    this.notifications.show(
      'success',
      'Todos os conflitos resolvidos. Clique em Continuar no painel Conflitos para concluir.',
    );
  }

  protected close(): void {
    void this.store.closeDiff();
  }

  // Carregamento

  private async load(path: string): Promise<void> {
    this.state.set({ kind: 'loading' });
    this.choices.set(new Map());
    this.manual.set(null);
    this.focused.set(0);
    this.lastClick = null;
    const [content, info] = await Promise.all([
      this.store
        .readFile({
          target: { kind: 'working', staged: false, untracked: false },
          file: { path, status: 'conflicted' },
        })
        .catch(() => null),
      this.store.conflictInfo(path).catch(() => null),
    ]);
    if (this.store.conflictPath() !== path) return;
    this.info.set(info);
    if (content?.kind !== 'text') {
      this.state.set({ kind: 'whole', text: null });
      return;
    }
    const parsed = parseConflicts(content.content);
    const lines = content.content.split('\n').length;
    this.state.set(
      parsed.conflicts.length && lines <= MAX_LINES
        ? { kind: 'text', parsed }
        : { kind: 'whole', text: content.content },
    );
  }

  private sideRows(side: Side): SideRow[] {
    const parsed = this.parsed();
    if (!parsed) return [];
    this.highlighter.ready();
    const rows: Omit<SideRow, 'html'>[] = [];
    const texts: string[] = [];
    let number = 0;
    for (const segment of parsed.segments) {
      if (segment.kind === 'common') {
        for (const line of segment.lines) {
          rows.push({ kind: 'common', number: ++number, conflict: null, line: null });
          texts.push(line);
        }
        continue;
      }
      rows.push({ kind: 'header', number: null, conflict: segment.index, line: null });
      segment[side].forEach((line, index) => {
        rows.push({ kind: 'conflict', number: ++number, conflict: segment.index, line: index });
        texts.push(line);
      });
    }
    const html = this.highlighter.lines(texts.join('\n'), this.store.conflictPath() ?? '');
    let textIndex = 0;
    return rows.map((row) => ({
      ...row,
      html: row.kind === 'header' ? '' : (html[textIndex++] ?? ''),
    }));
  }

  private update(conflict: number, side: Side, change: (set: Set<number>) => void): void {
    const current = this.choices().get(conflict);
    const sets = {
      ours: new Set(current?.ours),
      theirs: new Set(current?.theirs),
    };
    change(sets[side]);
    const first: Side =
      current && (current.ours.size || current.theirs.size) ? current.first : side;
    this.choices.update((choices) => {
      const next = new Map(choices);
      // Soltar todas as linhas desfaz a escolha: o conflito volta a ficar pendente.
      if (!sets.ours.size && !sets.theirs.size) next.delete(conflict);
      else next.set(conflict, { ...sets, first });
      return next;
    });
  }

  private async confirmLeave(): Promise<boolean> {
    if (!this.dirty()) return true;
    return this.dialogs.confirm({
      title: 'Sair sem salvar a resolução?',
      message: 'As escolhas feitas neste arquivo ainda não foram gravadas.',
      confirmLabel: 'Sair sem salvar',
      danger: true,
    });
  }
}
