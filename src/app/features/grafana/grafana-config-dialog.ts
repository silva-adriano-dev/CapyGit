import { Component, computed, inject, signal } from '@angular/core';
import { DialogRef } from '@angular/cdk/dialog';
import type { GrafanaConfigInput, GrafanaTestResult } from '../../../../shared/types';
import { CAPYGIT_API, errorMessage } from '../../core/api/capygit-api';
import { GrafanaStore } from './grafana.store';

/** Endereço, usuário e senha do Grafana, com teste de conexão antes de salvar. */
@Component({
  selector: 'app-grafana-config-dialog',
  styles: `
    .hint {
      margin: 0;
      color: var(--capy-text-faint);
      font-size: 11px;
      line-height: 1.45;
    }

    .result {
      margin: 0;
      padding: 8px 10px;
      font-size: 11.5px;
      border-radius: var(--capy-radius);
    }

    .result--ok {
      color: var(--capy-success);
      background: color-mix(in srgb, var(--capy-success) 12%, transparent);
    }

    .result--error {
      color: var(--capy-danger);
      background: var(--capy-danger-soft);
    }

    .dialog__actions .test {
      margin-right: auto;
    }
  `,
  template: `
    <form class="dialog" aria-labelledby="grafana-title" (submit)="save($event)">
      <h2 id="grafana-title" class="dialog__title">Conexão com o Grafana</h2>
      <label class="field">
        <span class="field__label">Endereço</span>
        <input
          class="field__input mono"
          placeholder="https://grafana.suaempresa.com.br"
          [value]="url()"
          (input)="url.set($any($event.target).value); result.set(null)"
          cdkFocusInitial
        />
      </label>
      <label class="field">
        <span class="field__label">Usuário</span>
        <input
          class="field__input"
          autocomplete="username"
          [value]="user()"
          (input)="user.set($any($event.target).value); result.set(null)"
        />
      </label>
      <label class="field">
        <span class="field__label">Senha</span>
        <input
          class="field__input mono"
          type="password"
          autocomplete="current-password"
          [placeholder]="hasPassword ? '•••••••• (salva; deixe vazio para manter)' : ''"
          [value]="password()"
          (input)="password.set($any($event.target).value); result.set(null)"
        />
      </label>
      <p class="hint">
        O mesmo usuário e senha da tela de login do Grafana. A senha fica guardada cifrada no cofre
        de senhas do sistema e só é enviada para este endereço.
      </p>
      @if (result(); as result) {
        <p class="result" [class.result--ok]="result.ok" [class.result--error]="!result.ok">
          {{ result.message }}
        </p>
      }
      <div class="dialog__actions">
        <button type="button" class="button test" [disabled]="!filled() || busy()" (click)="test()">
          {{ busy() === 'test' ? 'Testando…' : 'Testar conexão' }}
        </button>
        <button type="button" class="button" (click)="ref.close()">Cancelar</button>
        <button type="submit" class="button button--primary" [disabled]="!filled() || !!busy()">
          {{ busy() === 'save' ? 'Salvando…' : 'Salvar' }}
        </button>
      </div>
    </form>
  `,
})
export class GrafanaConfigDialog {
  protected readonly ref = inject(DialogRef);
  private readonly api = inject(CAPYGIT_API);
  private readonly grafana = inject(GrafanaStore);

  private readonly current = this.grafana.config();
  protected readonly hasPassword = this.current?.hasPassword ?? false;
  protected readonly url = signal(this.current?.url ?? '');
  protected readonly user = signal(this.current?.user ?? '');
  protected readonly password = signal('');
  protected readonly result = signal<GrafanaTestResult | null>(null);
  protected readonly busy = signal<'test' | 'save' | null>(null);
  protected readonly filled = computed(
    () => !!this.url().trim() && !!this.user().trim() && (this.hasPassword || !!this.password()),
  );

  private input(): GrafanaConfigInput {
    const password = this.password();
    return { url: this.url(), user: this.user(), ...(password ? { password } : {}) };
  }

  protected async test(): Promise<void> {
    this.busy.set('test');
    try {
      this.result.set(await this.api.invoke('grafana:test', this.input()));
    } catch (error) {
      this.result.set({ ok: false, message: errorMessage(error) });
    } finally {
      this.busy.set(null);
    }
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.filled() || this.busy()) return;
    this.busy.set('save');
    try {
      this.grafana.config.set(await this.api.invoke('grafana:saveConfig', this.input()));
      this.ref.close();
      void this.grafana.reloadAll();
    } catch (error) {
      this.result.set({ ok: false, message: errorMessage(error) });
    } finally {
      this.busy.set(null);
    }
  }
}
