import { Component, inject } from '@angular/core';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import { Icon } from '../../shared/icon/icon';

@Component({
  selector: 'app-notifications',
  imports: [Icon],
  styles: `
    :host {
      position: fixed;
      right: 16px;
      bottom: 36px;
      z-index: 1100;
      display: grid;
      gap: 8px;
      width: min(380px, calc(100vw - 32px));
    }

    .toast {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      padding: 10px 12px;
      background: var(--capy-surface-3);
      border: 1px solid var(--capy-border-strong);
      border-left: 3px solid var(--capy-accent);
      border-radius: 8px;
      box-shadow: var(--capy-shadow);
      animation: enter 160ms ease-out;
    }

    .toast--success {
      border-left-color: var(--capy-success);
    }

    .toast--error {
      border-left-color: var(--capy-danger);
    }

    .toast__message {
      flex: 1;
      white-space: pre-wrap;
      word-break: break-word;
    }

    @keyframes enter {
      from {
        opacity: 0;
        transform: translateY(6px);
      }
    }
  `,
  template: `
    @for (notification of store.notifications(); track notification.id) {
      <div
        class="toast"
        [class]="'toast toast--' + notification.kind"
        [attr.role]="notification.kind === 'error' ? 'alert' : 'status'"
      >
        <span class="toast__message">{{ notification.message }}</span>
        <button
          type="button"
          class="icon-button icon-button--small"
          title="Fechar"
          (click)="store.dismiss(notification.id)"
        >
          <app-icon name="close" [size]="13" />
        </button>
      </div>
    }
  `,
})
export class Notifications {
  protected readonly store = inject(NotificationsStore);
}
