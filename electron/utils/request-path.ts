import { isAbsolute, join, normalize, relative } from 'node:path';

/** Caminhos sem extensão caem no index.html (SPA); qualquer tentativa de sair da pasta é recusada. */
export function resolveRequestPath(rendererDir: string, pathname: string): string | null {
  const decoded = decodeURIComponent(pathname);
  const isAsset = /\.[a-z0-9]+$/i.test(decoded);
  const candidate = normalize(join(rendererDir, isAsset ? decoded : 'index.html'));
  const fromRoot = relative(rendererDir, candidate);
  if (fromRoot.startsWith('..') || isAbsolute(fromRoot)) return null;
  return candidate;
}
