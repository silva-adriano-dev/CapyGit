import { Component, computed, inject, signal } from '@angular/core';
import { DialogRef } from '@angular/cdk/dialog';
import type { JenkinsConfigInput, JenkinsTestResult } from '../../../../shared/types';
import { CAPYGIT_API, errorMessage } from '../../core/api/capygit-api';
import { JenkinsStore } from './jenkins.store';

/** Endereço, usuário e API token do Jenkins, com teste de conexão antes de salvar. */
@Component({
  selector: 'app-jenkins-config-dialog',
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
    <form class="dialog" aria-labelledby="jenkins-title" (submit)="save($event)">
      <h2 id="jenkins-title" class="dialog__title">Conexão com o Jenkins</h2>
      <label class="field">
        <span class="field__label">Endereço</span>
        <input
          class="field__input mono"
          placeholder="https://jenkins.suaempresa.com.br"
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
        <span class="field__label">API token</span>
        <input
          class="field__input mono"
          type="password"
          autocomplete="off"
          [placeholder]="hasToken ? '•••••••• (salvo; deixe vazio para manter)' : ''"
          [value]="token()"
          (input)="token.set($any($event.target).value); result.set(null)"
        />
      </label>
      <p class="hint">
        Gere o token no Jenkins em: seu nome (canto superior direito) → Configure → API Token → Add
        new Token. Ele fica guardado cifrado no cofre de senhas do sistema.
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
export class JenkinsConfigDialog {
  protected readonly ref = inject(DialogRef);
  private readonly api = inject(CAPYGIT_API);
  private readonly jenkins = inject(JenkinsStore);

  private readonly current = this.jenkins.config();
  protected readonly hasToken = this.current?.hasToken ?? false;
  protected readonly url = signal(this.current?.url ?? '');
  protected readonly user = signal(this.current?.user ?? '');
  protected readonly token = signal('');
  protected readonly result = signal<JenkinsTestResult | null>(null);
  protected readonly busy = signal<'test' | 'save' | null>(null);
  protected readonly filled = computed(
    () => !!this.url().trim() && !!this.user().trim() && (this.hasToken || !!this.token().trim()),
  );

  private input(): JenkinsConfigInput {
    const token = this.token().trim();
    return { url: this.url(), user: this.user(), ...(token ? { token } : {}) };
  }

  protected async test(): Promise<void> {
    this.busy.set('test');
    try {
      this.result.set(await this.api.invoke('jenkins:test', this.input()));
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
      this.jenkins.config.set(await this.api.invoke('jenkins:saveConfig', this.input()));
      this.ref.close();
      void this.jenkins.refresh();
    } catch (error) {
      this.result.set({ ok: false, message: errorMessage(error) });
    } finally {
      this.busy.set(null);
    }
  }
}
