import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC_CHANNELS,
  IPC_EVENTS,
  type CapyGitApi,
  type IpcChannel,
  type IpcEvent,
} from '../shared/types';

// Empacotado com esbuild: o preload com sandbox só pode dar `require` no próprio `electron`.

const allowedChannels = new Set<string>(IPC_CHANNELS);
const allowedEvents = new Set<string>(IPC_EVENTS);

const api: CapyGitApi = {
  invoke: (channel: IpcChannel, ...args: unknown[]) => {
    if (!allowedChannels.has(channel))
      return Promise.reject(new Error(`Canal desconhecido: ${channel}`));
    return ipcRenderer.invoke(channel, args[0]);
  },
  on: (event: IpcEvent, listener: (payload: unknown) => void) => {
    if (!allowedEvents.has(event)) throw new Error(`Evento desconhecido: ${event}`);
    const wrapped = (_event: IpcRendererEvent, payload: unknown) => listener(payload);
    ipcRenderer.on(event, wrapped);
    return () => ipcRenderer.removeListener(event, wrapped);
  },
} as CapyGitApi;

contextBridge.exposeInMainWorld('api', api);
