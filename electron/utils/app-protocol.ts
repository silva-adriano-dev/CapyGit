import { net, protocol } from 'electron';
import { pathToFileURL } from 'node:url';
import { resolveRequestPath } from './request-path';

export const APP_SCHEME = 'app';
export const APP_HOST = 'capygit';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // Angular injeta os estilos dos componentes em tags <style>.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');

/** Precisa rodar antes do evento `ready`. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** Serve o build do Angular em `app://capygit/` em vez de `file://`, com CSP restritiva. */
export function serveAngularBuild(rendererDir: string): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const filePath = resolveRequestPath(rendererDir, new URL(request.url).pathname);
    if (!filePath) return new Response('Não encontrado', { status: 404 });

    const response = await net.fetch(pathToFileURL(filePath).toString());
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    return new Response(response.body, { status: response.status, headers });
  });
}
