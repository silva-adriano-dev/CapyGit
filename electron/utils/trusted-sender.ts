import { APP_ORIGIN } from './app-protocol';

let devServerOrigin: string | null = null;

export function trustDevServer(url: string): void {
  devServerOrigin = originOf(url);
}

export function isTrustedSender(url: string | undefined): boolean {
  if (!url) return false;
  const origin = originOf(url);
  return origin !== null && (origin === APP_ORIGIN || origin === devServerOrigin);
}

/** `URL.origin` do Node devolve "null" para esquemas próprios como `app:`, por isso a origem é montada à mão. */
function originOf(url: string): string | null {
  try {
    const { protocol, host } = new URL(url);
    return `${protocol}//${host}`;
  } catch {
    return null;
  }
}
