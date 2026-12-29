import { Component, inject, input, model, OnInit, signal } from '@angular/core';
import type { BitwardenItem, BitwardenItemRef, BitwardenStatus } from '../../../../shared/types';
import { CAPYGIT_API, errorMessage } from '../../core/api/capygit-api';

/**
 * Escolha do item do Bitwarden de onde vem a senha. Desbloqueia o cofre quando preciso e busca
 * os logins pelo nome; os do mesmo servidor de `url` aparecem primeiro como sugestão. Nada aqui
 * recebe a senha: só nome, usuário e endereços de cada item.
 */
@Component({
  selector: 'app-bitwarden-picker',
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .hint {
      margin: 0;
      color: var(--capy-text-faint);
      font-size: 11px;
      line-height: 1.45;
    }

    .error {
      margin: 0;
      padding: 6px 8px;
      font-size: 11.5px;
      color: var(--capy-danger);
      background: var(--capy-danger-soft);
      border-radius: var(--capy-radius);
    }

    .row {
      display: flex;
      gap: 6px;
    }

    .row .field__input {
      flex: 1;
    }

    .chosen {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 10px;
      font-size: 12px;
      border: 1px solid var(--capy-border);
      border-radius: var(--capy-radius);
    }

    .chosen strong {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .items {
      display: flex;
      flex-direction: column;
      max-height: 180px;
      margin: 0;
      padding: 0;
      overflow: auto;
      list-style: none;
      border: 1px solid var(--capy-border);
      border-radius: var(--capy-radius);
    }

    .item {
      display: flex;
      flex-direction: column;
      gap: 2px;
      width: 100%;
      padding: 6px 10px;
      text-align: left;
      color: inherit;
      background: none;
      border: 0;
      border-bottom: 1px solid var(--capy-border);
      cursor: pointer;
    }

    .item:hover,
    .item:focus-visible {
      background: var(--capy-hover, color-mix(in srgb, currentColor 8%, transparent));
    }

    .item__name {
      display: flex;
      gap: 6px;
      align-items: center;
      font-size: 12px;
    }

    .item__meta {
      overflow: hidden;
      font-size: 11px;
      color: var(--capy-text-faint);
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .badge {
      padding: 0 6px;
      font-size: 10px;
      color: var(--capy-success);
      background: color-mix(in srgb, var(--capy-success) 12%, transparent);
      border-radius: 8px;
    }
  `,
  template: `
    @if (selected(); as item) {
      <div class="chosen">
        <span>Item:</span>
        <strong>{{ item.name || item.id }}</strong>
        <button type="button" class="button" (click)="selected.set(null)">Trocar</button>
      </div>
      <p class="hint">
        A senha é lida desse item do Bitwarden quando o CapyGit precisa e fica só na memória. Se
        você trocar a senha no Bitwarden, o CapyGit já usa a nova.
      </p>
    } @else {
      @switch (stateKind()) {
        @case ('checking') {
          <p class="hint">Procurando o Bitwarden…</p>
        }
        @case ('missing') {
          <p class="hint">
            A ferramenta de linha de comando do Bitwarden (<code>bw</code>) não foi encontrada.
            Instale o "Bitwarden CLI" pelo site do Bitwarden, entre na conta com
            <code>bw login</code> no terminal e abra esta janela de novo.
          </p>
        }
        @case ('unauthenticated') {
          <p class="hint">
            Entre na sua conta do Bitwarden uma vez pelo terminal, com <code>bw login</code>, e
            clique em "Verificar de novo".
          </p>
          <div>
            <button type="button" class="button" (click)="checkStatus()">Verificar de novo</button>
          </div>
        }
        @case ('locked') {
          <div class="field">
            <label class="field__label" for="bitwarden-master">Senha mestra do Bitwarden</label>
            <div class="row">
              <input
                id="bitwarden-master"
                class="field__input"
                type="password"
                autocomplete="off"
                [value]="master()"
                (input)="master.set($any($event.target).value)"
                (keydown.enter)="$event.preventDefault(); unlock()"
              />
              <button
                type="button"
                class="button"
                [disabled]="!master() || busy()"
                (click)="unlock()"
              >
                {{ busy() ? 'Desbloqueando…' : 'Desbloquear' }}
              </button>
            </div>
          </div>
          <p class="hint">
            Usada só para abrir o cofre agora; o CapyGit não grava a senha mestra. O cofre fica
            aberto para ele até você fechar o app.
          </p>
        }
        @case ('unlocked') {
          <label class="field">
            <span class="field__label">Item do Bitwarden</span>
            <input
              class="field__input"
              placeholder="Buscar pelo nome do item"
              [value]="query()"
              (input)="onQuery($any($event.target).value)"
            />
          </label>
          @if (items().length) {
            <ul class="items">
              @for (item of items(); track item.id) {
                <li>
                  <button type="button" class="item" (click)="choose(item)">
                    <span class="item__name">
                      {{ item.name }}
                      @if (item.suggested) {
                        <span class="badge">mesmo servidor</span>
                      }
                    </span>
                    <span class="item__meta">
                      {{ item.user || 'sem usuário' }}
                      @if (item.uris.length) {
                        · {{ item.uris[0] }}
                      }
                    </span>
                  </button>
                </li>
              }
            </ul>
          } @else if (!busy()) {
            <p class="hint">Nenhum login encontrado com esse nome.</p>
          }
        }
      }
      @if (error(); as error) {
        <p class="error">{{ error }}</p>
      }
    }
  `,
})
export class BitwardenPicker implements OnInit {
  private readonly api = inject(CAPYGIT_API);

  /** Endereço do servidor sendo configurado: os itens dele aparecem primeiro. */
  readonly url = input('');
  readonly selected = model<BitwardenItemRef | null>(null);

  protected readonly status = signal<BitwardenStatus | null>(null);
  protected readonly items = signal<readonly BitwardenItem[]>([]);
  protected readonly query = signal('');
  protected readonly master = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    void this.checkStatus();
  }

  protected stateKind(): 'checking' | 'missing' | BitwardenStatus['state'] {
    const status = this.status();
    if (!status) return 'checking';
    return status.installed ? status.state : 'missing';
  }

  protected async checkStatus(): Promise<void> {
    this.error.set(null);
    try {
      this.status.set(await this.api.invoke('bitwarden:status'));
      if (this.status()?.state === 'unlocked') await this.search();
    } catch (error) {
      this.error.set(errorMessage(error));
    }
  }

  protected async unlock(): Promise<void> {
    if (!this.master() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.status.set(await this.api.invoke('bitwarden:unlock', { password: this.master() }));
      this.master.set('');
      await this.search();
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected onQuery(value: string): void {
    this.query.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.search(), 300);
  }

  private async search(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      this.items.set(
        await this.api.invoke('bitwarden:search', { query: this.query(), url: this.url() }),
      );
    } catch (error) {
      this.items.set([]);
      this.error.set(errorMessage(error));
      // Trancado por fora (ou sessão vencida): volta a pedir a senha mestra.
      void this.api.invoke('bitwarden:status').then((status) => this.status.set(status));
    } finally {
      this.busy.set(false);
    }
  }

  protected choose(item: BitwardenItem): void {
    this.selected.set({ id: item.id, name: item.name });
  }
}
