import { Injectable, signal } from '@angular/core';

export type NotificationKind = 'success' | 'error' | 'info';

export interface AppNotification {
  readonly id: number;
  readonly kind: NotificationKind;
  readonly message: string;
}

const DURATION_MS: Readonly<Record<NotificationKind, number>> = {
  success: 3_500,
  info: 4_000,
  error: 9_000,
};

/** Avisos de sucesso e erro (X2), que somem sozinhos. */
@Injectable({ providedIn: 'root' })
export class NotificationsStore {
  private nextId = 1;
  private readonly state = signal<readonly AppNotification[]>([]);

  readonly notifications = this.state.asReadonly();

  show(kind: NotificationKind, message: string): void {
    const notification = { id: this.nextId++, kind, message };
    this.state.update((list) => [...list.slice(-3), notification]);
    setTimeout(() => this.dismiss(notification.id), DURATION_MS[kind]);
  }

  dismiss(id: number): void {
    this.state.update((list) => list.filter((notification) => notification.id !== id));
  }
}
