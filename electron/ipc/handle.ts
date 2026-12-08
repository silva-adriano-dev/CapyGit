import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { IpcChannel, IpcRequest, IpcResponse } from '../../shared/types';
import { isTrustedSender } from '../utils/trusted-sender';

/**
 * Registra um handler tipado pelo contrato e recusa chamadas de origens que não são o app.
 * O `request` é tipado como `Partial` porque vem do renderer: cada handler valida o que usa.
 */
export function handle<C extends IpcChannel>(
  channel: C,
  handler: (
    request: Partial<NonNullable<IpcRequest<C>>> | undefined,
    event: IpcMainInvokeEvent,
  ) => Promise<IpcResponse<C>>,
): void {
  ipcMain.handle(channel, (event, request: Partial<NonNullable<IpcRequest<C>>> | undefined) => {
    if (!isTrustedSender(event.senderFrame?.url)) {
      throw new Error(`Origem não autorizada para o canal ${channel}`);
    }
    return handler(request, event);
  });
}
