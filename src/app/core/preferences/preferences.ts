import type { CapyGitApi } from '../../../../shared/types';

/**
 * Preferências da interface (`capygit.*`). Ficam no `localStorage`, para leitura imediata, e
 * também no arquivo `preferencias.json` da pasta de configuração do CapyGit, que vale mais que o
 * `localStorage` ao abrir: abas, tema e painéis sobrevivem a reinstalar o app.
 */
const PREFIX = 'capygit.';
/** Arrastar um painel grava muitas vezes seguidas: só a última vai para o arquivo. */
const WRITE_DELAY_MS = 250;

let api: CapyGitApi | null = null;
const pending = new Map<string, string | null>();
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * Antes de a interface abrir: traz as preferências do arquivo comum. Sem arquivo ainda, manda as
 * que já estavam salvas nesta versão. Num navegador comum (sem app), fica só o `localStorage`.
 */
export async function syncPreferences(target: CapyGitApi, storage: Storage = localStorage) {
  let saved: Record<string, string> | null;
  try {
    saved = await target.invoke('prefs:load');
  } catch {
    return;
  }
  api = target;
  const localKeys = Object.keys(storage).filter((key) => key.startsWith(PREFIX));
  if (saved === null) {
    for (const key of localKeys) queue(key, storage.getItem(key));
    flushPreferences();
    return;
  }
  for (const key of localKeys) if (!(key in saved)) storage.removeItem(key);
  for (const [key, value] of Object.entries(saved)) storage.setItem(key, value);
}

export const preferences = {
  get: (key: string): string | null => localStorage.getItem(key),
  set(key: string, value: string): void {
    localStorage.setItem(key, value);
    queue(key, value);
  },
  remove(key: string): void {
    localStorage.removeItem(key);
    queue(key, null);
  },
};

/** Grava já o que está pendente (antes de trocar de versão ou fechar). */
export function flushPreferences(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const target = api;
  if (!target) return pending.clear();
  for (const [key, value] of pending) {
    target.invoke('prefs:set', { key, value }).catch(() => undefined);
  }
  pending.clear();
}

function queue(key: string, value: string | null): void {
  if (!api) return;
  pending.set(key, value);
  timer ??= setTimeout(flushPreferences, WRITE_DELAY_MS);
}

/** Só para os testes: volta ao estado inicial. */
export function resetPreferencesForTests(): void {
  api = null;
  pending.clear();
  if (timer) clearTimeout(timer);
  timer = null;
}
