import { Component, computed, inject, signal } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import type { GrafanaDatasource, GrafanaPending, GrafanaService } from '../../../../shared/types';
import { errorMessage } from '../../core/api/capygit-api';
import { GrafanaStore } from './grafana.store';

export interface GrafanaServiceDialogData {
  readonly branch: string;
  /** Job do Jenkins a que o serviço fica ligado; `null` para um serviço avulso. */
  readonly jenkinsJob: string | null;
  /** O que a busca automática achou de parecido, quando não deu para decidir sozinha. */
  readonly pending?: GrafanaPending | null;
  /** Serviço que está sendo trocado. */
  readonly current?: GrafanaService | null;
}

/** Quantos valores a lista mostra de uma vez; a busca acha os outros. */
const SHOWN = 300;

/** `{job="loja-hmg/api"}` → `['job', 'loja-hmg/api']`, para reabrir a escolha onde estava. */
function parseSelector(query: string): [string, string] | null {
  const match = /^\{\s*([A-Za-z_][\w]*)\s*=\s*"((?:[^"\\]|\\.)*)"\s*\}$/.exec(query.trim());
  return match ? [match[1], match[2].replace(/\\(.)/g, '$1')] : null;
}

function selectorOf(label: string, value: string): string {
  return `{${label}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"}`;
}

/**
 * Escolha do serviço cujos logs a aba mostra: fonte Loki, rótulo e valor vêm de listas do
 * próprio Loki; "Consulta manual" aceita qualquer seletor LogQL.
 */
@Component({
  selector: 'app-grafana-service-dialog',
  styles: `
    .dialog {
      width: 560px;
    }

    .row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }

    select.field__input {
      padding: 0 6px;
    }

    /* Coluna com rolagem: as linhas não encolhem quando a lista tem centenas de serviços. */
    .values {
      display: flex;
      flex-direction: column;
      max-height: 240px;
      overflow-y: auto;
      background: var(--capy-bg);
      border: 1px solid var(--capy-border-strong);
      border-radius: var(--capy-radius);
    }

    .values__group {
      padding: 6px 10px 2px;
      color: var(--capy-text-faint);
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }

    .values__group,
    .values__item,
    .values__empty {
      flex: none;
    }

    .values__item {
      padding: 4px 10px;
      overflow: hidden;
      color: var(--capy-text);
      font: inherit;
      font-family: var(--capy-font-mono);
      font-size: 11.5px;
      text-align: left;
      text-overflow: ellipsis;
      white-space: nowrap;
      background: none;
      border: 0;
      cursor: pointer;

      &:hover {
        background: var(--capy-hover);
      }
    }

    .values__item--chosen,
    .values__item--chosen:hover {
      color: var(--capy-on-accent);
      background: var(--capy-accent);
    }

    .values__empty {
      margin: 0;
      padding: 10px;
      color: var(--capy-text-faint);
      font-size: 11.5px;
    }

    .hint {
      margin: 0;
      color: var(--capy-text-faint);
      font-size: 11px;
      line-height: 1.45;
    }

    .error {
      margin: 0;
      padding: 8px 10px;
      color: var(--capy-danger);
      font-size: 11.5px;
      background: var(--capy-danger-soft);
      border-radius: var(--capy-radius);
    }

    .mode {
      display: flex;
      gap: 6px;
      align-items: center;
      color: var(--capy-text-muted);
      font-size: 11.5px;
    }

    .dialog__actions .ignore {
      margin-right: auto;
    }
  `,
  template: `
    <form class="dialog" aria-labelledby="grafana-service-title" (submit)="save($event)">
      <h2 id="grafana-service-title" class="dialog__title">
        {{ data.current ? 'Trocar serviço' : 'Escolher serviço' }} · {{ data.branch }}
      </h2>
      <p class="hint">
        @if (data.jenkinsJob) {
          Logs do job do Jenkins <strong>{{ data.jenkinsJob }}</strong>.
        }
        Escolha a fonte Loki, o rótulo que separa os serviços (geralmente <code>job</code>, no
        formato <code>namespace/serviço</code>) e o serviço. A escolha fica salva no projeto.
      </p>

      <div class="row">
        <label class="field">
          <span class="field__label">Fonte Loki</span>
          <select
            class="field__input"
            [value]="datasource()"
            (change)="changeDatasource($any($event.target).value)"
          >
            @for (source of datasources(); track source.uid) {
              <option [value]="source.uid" [selected]="source.uid === datasource()">
                {{ source.name }}
              </option>
            }
          </select>
        </label>
        @if (!manual()) {
          <label class="field">
            <span class="field__label">Rótulo</span>
            <select
              class="field__input"
              [value]="label()"
              (change)="changeLabel($any($event.target).value)"
            >
              @for (name of labels(); track name) {
                <option [value]="name" [selected]="name === label()">{{ name }}</option>
              }
            </select>
          </label>
        }
      </div>

      @if (manual()) {
        <label class="field">
          <span class="field__label">Consulta LogQL</span>
          <textarea
            class="field__input mono"
            rows="3"
            placeholder='{namespace="loja-hmg", app="loja-api"}'
            [value]="query()"
            (input)="query.set($any($event.target).value)"
          ></textarea>
        </label>
      } @else {
        <label class="field">
          <span class="field__label">Serviço</span>
          <input
            class="field__input"
            placeholder="Buscar…"
            [value]="search()"
            (input)="search.set($any($event.target).value)"
            cdkFocusInitial
          />
        </label>
        <div class="values" role="listbox" aria-label="Serviços">
          @if (loadingValues()) {
            <p class="values__empty">Carregando a lista do Loki…</p>
          } @else {
            @if (suggested().length) {
              <span class="values__group">Mais parecidos</span>
              @for (value of suggested(); track value) {
                <button
                  type="button"
                  role="option"
                  class="values__item"
                  [class.values__item--chosen]="value === value_()"
                  [attr.aria-selected]="value === value_()"
                  [title]="value"
                  (click)="choose(value)"
                >
                  {{ value }}
                </button>
              }
              <span class="values__group">Todos</span>
            }
            @for (value of shown(); track value) {
              <button
                type="button"
                role="option"
                class="values__item"
                [class.values__item--chosen]="value === value_()"
                [attr.aria-selected]="value === value_()"
                [title]="value"
                (click)="choose(value)"
              >
                {{ value }}
              </button>
            } @empty {
              <p class="values__empty">Nenhum valor com esse texto.</p>
            }
            @if (hidden()) {
              <p class="values__empty">E mais {{ hidden() }}: refine a busca.</p>
            }
          }
        </div>
      }

      <label class="field">
        <span class="field__label">Nome na aba</span>
        <input
          class="field__input"
          [value]="name()"
          (input)="name.set($any($event.target).value)"
        />
      </label>

      <label class="mode">
        <input type="checkbox" [checked]="manual()" (change)="toggleManual()" />
        Consulta manual (para combinar vários rótulos)
      </label>

      @if (error(); as error) {
        <p class="error">{{ error }}</p>
      }

      <div class="dialog__actions">
        @if (data.jenkinsJob && !data.current) {
          <button
            type="button"
            class="button ignore"
            title="Este job não manda logs para o Loki: a busca automática não pergunta mais"
            (click)="ignore()"
          >
            Sem logs
          </button>
        }
        <button type="button" class="button" (click)="ref.close()">Cancelar</button>
        <button type="submit" class="button button--primary" [disabled]="!ready() || busy()">
          {{ busy() ? 'Salvando…' : 'Salvar' }}
        </button>
      </div>
    </form>
  `,
})
export class GrafanaServiceDialog {
  protected readonly ref = inject(DialogRef);
  protected readonly data = inject<GrafanaServiceDialogData>(DIALOG_DATA);
  private readonly grafana = inject(GrafanaStore);

  protected readonly datasources = signal<readonly GrafanaDatasource[]>([]);
  protected readonly datasource = signal('');
  protected readonly labels = signal<readonly string[]>([]);
  protected readonly label = signal('');
  private readonly values = signal<readonly string[]>([]);
  protected readonly loadingValues = signal(false);
  protected readonly search = signal(this.data.pending?.environment ?? '');
  /** Valor escolhido na lista (`value_` porque `value` é a variável do `@for`). */
  protected readonly value_ = signal('');
  protected readonly manual = signal(false);
  protected readonly query = signal(this.data.current?.query ?? '');
  protected readonly name = signal(this.data.current?.name ?? '');
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  /** O nome acompanha o valor escolhido até a pessoa mexer nele. */
  private nameTouched = !!this.data.current;

  protected readonly suggested = computed(() => {
    const candidates = this.data.pending?.candidates ?? [];
    return this.label() === this.data.pending?.label ? candidates : [];
  });
  private readonly filtered = computed(() => {
    const words = this.search().toLowerCase().split(/\s+/).filter(Boolean);
    return this.values().filter((value) => {
      const lower = value.toLowerCase();
      return words.every((word) => lower.includes(word));
    });
  });
  protected readonly shown = computed(() => this.filtered().slice(0, SHOWN));
  protected readonly hidden = computed(() => Math.max(0, this.filtered().length - SHOWN));
  protected readonly ready = computed(
    () =>
      !!this.datasource() &&
      !!this.name().trim() &&
      (this.manual() ? !!this.query().trim() : !!this.value_()),
  );

  constructor() {
    void this.start();
  }

  private async start(): Promise<void> {
    try {
      const sources = await this.grafana.datasources();
      this.datasources.set(sources);
      const initial =
        this.data.current?.datasource ??
        this.data.pending?.datasource ??
        sources.find((source) => source.isDefault)?.uid ??
        sources[0]?.uid ??
        '';
      if (!initial) {
        this.error.set('Nenhuma fonte Loki disponível para o seu usuário do Grafana.');
        return;
      }
      const parsed = this.data.current ? parseSelector(this.data.current.query) : null;
      if (this.data.current && !parsed) this.manual.set(true);
      await this.changeDatasource(initial, parsed?.[0] ?? this.data.pending?.label ?? null);
      if (parsed) {
        this.value_.set(parsed[1]);
        this.search.set('');
      }
    } catch (error) {
      this.error.set(errorMessage(error));
    }
  }

  protected async changeDatasource(uid: string, preferred: string | null = null): Promise<void> {
    this.datasource.set(uid);
    this.error.set(null);
    try {
      const labels = await this.grafana.labels(uid);
      this.labels.set(labels);
      const label =
        (preferred && labels.includes(preferred) ? preferred : null) ??
        ['job', 'service_name', 'app', 'container'].find((name) => labels.includes(name)) ??
        labels[0] ??
        '';
      await this.changeLabel(label);
    } catch (error) {
      this.error.set(errorMessage(error));
    }
  }

  protected async changeLabel(label: string): Promise<void> {
    this.label.set(label);
    this.value_.set('');
    this.values.set([]);
    if (!label) return;
    this.loadingValues.set(true);
    try {
      this.values.set(await this.grafana.labelValues(this.datasource(), label));
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.loadingValues.set(false);
    }
  }

  protected choose(value: string): void {
    this.value_.set(value);
    if (!this.nameTouched || !this.name().trim()) {
      this.name.set(value.split('/').pop() || value);
      this.nameTouched = false;
    }
  }

  protected toggleManual(): void {
    const manual = !this.manual();
    // Ao passar para a consulta manual, ela começa com o que estava escolhido na lista.
    if (manual && !this.query().trim() && this.value_())
      this.query.set(selectorOf(this.label(), this.value_()));
    this.manual.set(manual);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.ready() || this.busy()) return;
    this.busy.set(true);
    try {
      const query = this.manual() ? this.query().trim() : selectorOf(this.label(), this.value_());
      if (this.data.current && this.data.current.name !== this.name().trim()) {
        await this.grafana.removeService(this.data.branch, this.data.current.name);
      }
      await this.grafana.saveService({
        branch: this.data.branch,
        name: this.name().trim(),
        datasource: this.datasource(),
        query,
        jenkinsJob: this.data.current?.jenkinsJob ?? this.data.jenkinsJob,
        origin: 'manual',
      });
      this.ref.close();
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async ignore(): Promise<void> {
    if (!this.data.jenkinsJob) return;
    try {
      await this.grafana.ignoreJob(this.data.branch, this.data.jenkinsJob);
      this.ref.close();
    } catch (error) {
      this.error.set(errorMessage(error));
    }
  }
}
