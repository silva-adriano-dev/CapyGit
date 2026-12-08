import { BrowserWindow } from 'electron';
import type { IpcEvent, IpcEvents } from '../../shared/types';
import { parseProgress } from '../services/git/parsers';

export function emit<E extends IpcEvent>(event: E, payload: IpcEvents[E]): void {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(event, payload);
}

/** Converte o stderr de clone/fetch/pull/push em eventos de progresso (N7). */
export function progressReporter(label: string): {
  onStderr: (chunk: string) => void;
  done: () => void;
} {
  emit('op:progress', { label, percent: null, done: false });
  return {
    onStderr: (chunk) => {
      const progress = parseProgress(chunk);
      if (progress)
        emit('op:progress', {
          label: `${label}: ${progress.label}`,
          percent: progress.percent,
          done: false,
        });
    },
    done: () => emit('op:progress', { label, percent: 100, done: true }),
  };
}
