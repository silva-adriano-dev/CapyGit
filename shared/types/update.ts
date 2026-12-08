/** Estado da atualização automática, publicado pelo processo principal. */
export type UpdateState =
  /** Rodando do código-fonte ou na versão portátil: não há como se atualizar sozinho. */
  | { readonly kind: 'unsupported'; readonly reason: string }
  | { readonly kind: 'idle'; readonly checkedAt: number | null }
  | { readonly kind: 'checking' }
  | { readonly kind: 'downloading'; readonly version: string; readonly percent: number }
  /** Baixada; instala ao reiniciar (ou ao fechar o app). */
  | { readonly kind: 'ready'; readonly version: string }
  | { readonly kind: 'error'; readonly message: string };
