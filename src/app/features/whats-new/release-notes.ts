/** O que mudou em cada versão, mostrado na janela de novidades. A mais nova vem primeiro. */
export interface ReleaseNotes {
  readonly version: string;
  readonly changes: readonly string[];
}

export const RELEASE_NOTES: readonly ReleaseNotes[] = [
  {
    version: '0.9.0',
    changes: [
      'Barra lateral mais leve: cada seção abre ao clicar no nome e o app lembra como você deixou. Na primeira vez, só Local vem aberta.',
      'Clicar num commit na árvore destaca na lateral as branches e tags dele, abrindo as pastas onde estão.',
      'Branches sem pasta (master, develop) aparecem antes das pastas (feature/, hotfix/).',
      'Clicar de novo na mesma branch leva a árvore de volta até ela.',
      'Pull e Push no clique direito da etiqueta da branch, direto na árvore.',
      'Esta janela de novidades, que aparece a cada atualização.',
    ],
  },
  {
    version: '0.8.0',
    changes: [
      'Abas arrastáveis, que quebram em mais linhas quando não cabem.',
      'Botão Descartar para todos os arquivos e clique direito com Preparar e Descartar, sempre com confirmação.',
    ],
  },
];

/** Notas da versão pedida; se ela não tiver notas próprias, as da versão mais recente. */
export function notesFor(version: string): ReleaseNotes | undefined {
  return RELEASE_NOTES.find((notes) => notes.version === version) ?? RELEASE_NOTES[0];
}
