/** Estado da atualização automática, publicado pelo processo principal. */
export type UpdateState =
  /** Rodando do código-fonte ou na versão portátil: não há como se atualizar sozinho. */
  | { readonly kind: 'unsupported'; readonly reason: string }
  | { readonly kind: 'idle'; readonly checkedAt: number | null }
  | { readonly kind: 'checking' }
  /** Versão nova no GitHub, com a lista de novidades da página da release. Só baixa quando pedir. */
  | { readonly kind: 'available'; readonly version: string; readonly changes: readonly string[] }
  | { readonly kind: 'downloading'; readonly version: string; readonly percent: number }
  /** Baixada e conferida; o instalador está abrindo. */
  | { readonly kind: 'ready'; readonly version: string }
  | { readonly kind: 'error'; readonly message: string };
