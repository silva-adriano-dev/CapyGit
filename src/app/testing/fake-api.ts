import type { CapyGitApi, IpcChannel, IpcEvent, IpcEvents } from '../../../shared/types';

type Handlers = Partial<Record<IpcChannel, (request: never) => unknown>>;

/** API falsa para testes: responde aos canais informados e permite disparar eventos do main. */
export function fakeApi(handlers: Handlers) {
  const listeners = new Map<IpcEvent, ((payload: unknown) => void)[]>();
  const calls: { channel: IpcChannel; request: unknown }[] = [];

  const api: CapyGitApi = {
    invoke: (async (channel: IpcChannel, request?: unknown) => {
      calls.push({ channel, request });
      const handler = handlers[channel];
      if (!handler) throw new Error(`Canal não simulado: ${channel}`);
      return handler(request as never);
    }) as CapyGitApi['invoke'],
    on: (event, listener) => {
      const list = listeners.get(event) ?? [];
      list.push(listener as (payload: unknown) => void);
      listeners.set(event, list);
      return () => undefined;
    },
  };

  const emit = <E extends IpcEvent>(event: E, payload: IpcEvents[E]) =>
    listeners.get(event)?.forEach((listener) => listener(payload));

  return { api, calls, emit };
}
