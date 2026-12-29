import { Component, computed, inject, signal } from '@angular/core';
import { DialogRef } from '@angular/cdk/dialog';
import type { GrafanaConfigInput, GrafanaTestResult } from '../../../../shared/types';
import type { BitwardenItemRef, SecretSource } from '../../../../shared/types';
import { CAPYGIT_API, errorMessage } from '../../core/api/capygit-api';
import { BitwardenPicker } from '../../shared/bitwarden-picker/bitwarden-picker';
import { GrafanaStore } from './grafana.store';

/** Endereço, usuário e senha do Grafana, com teste de conexão antes de salvar. */
@Component({
  selector: 'app-grafana-config-dialog',
  imports: [BitwardenPicker],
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

    .sources {
      display: flex;
      gap: 16px;
      font-size: 12px;
    }

    .sources label {
      display: flex;
      gap: 6px;
      align-items: center;
      cursor: pointer;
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
          (input)="onUrl($any($event.target).value)"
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
      <div class="field">
        <span class="field__label">De onde vem a senha</span>
        <div class="sources" role="radiogroup" aria-label="De onde vem a senha">
          <label>
            <input
              type="radio"
              name="source"
              [checked]="source() === 'keyring'"
              (change)="setSource('keyring')"
            />
            Digitar aqui
          </label>
          <label>
            <input
              type="radio"
              name="source"
              [checked]="source() === 'bitwarden'"
              (change)="setSource('bitwarden')"
            />
            Item do Bitwarden
          </label>
        </div>
      </div>
      @if (source() === 'keyring') {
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
          O mesmo usuário e senha da tela de login do Grafana. A senha fica guardada cifrada no
          cofre de senhas do sistema e só é enviada para este endereço.
        </p>
      } @else {
        <app-bitwarden-picker
          [url]="url()"
          [selected]="bitwardenItem()"
          (selectedChange)="bitwardenItem.set($event); result.set(null)"
        />
      }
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
  /** Segredo já guardado no cofre do sistema (com Bitwarden, a senha vem do item). */
  protected readonly hasPassword =
    (this.current?.hasPassword ?? false) && this.current?.source !== 'bitwarden';
  protected readonly source = signal<SecretSource>(this.current?.source ?? 'keyring');
  protected readonly bitwardenItem = signal<BitwardenItemRef | null>(
    this.current?.bitwardenItem ?? null,
  );
  protected readonly url = signal(this.current?.url ?? '');
  protected readonly user = signal(this.current?.user ?? '');
  protected readonly password = signal('');
  protected readonly result = signal<GrafanaTestResult | null>(null);
  protected readonly busy = signal<'test' | 'save' | null>(null);
  protected readonly filled = computed(
    () =>
      !!this.url().trim() &&
      !!this.user().trim() &&
      (this.source() === 'bitwarden'
        ? !!this.bitwardenItem()
        : this.hasPassword || !!this.password()),
  );

  protected onUrl(value: string): void {
    this.url.set(value);
    this.result.set(null);
    // Outro servidor: o item escolhido era deste, então o vínculo é desfeito.
    if (this.source() === 'bitwarden') this.bitwardenItem.set(null);
  }

  protected setSource(source: SecretSource): void {
    this.source.set(source);
    this.result.set(null);
  }

  private input(): GrafanaConfigInput {
    const item = this.bitwardenItem();
    if (this.source() === 'bitwarden' && item) {
      return { url: this.url(), user: this.user(), source: 'bitwarden', bitwardenItem: item.id };
    }
    const password = this.password();
    return {
      url: this.url(),
      user: this.user(),
      source: 'keyring',
      ...(password ? { password } : {}),
    };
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
