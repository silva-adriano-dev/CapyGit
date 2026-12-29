/** O que mudou em cada versão, mostrado na janela de novidades. A mais nova vem primeiro. */
export interface ReleaseNotes {
  readonly version: string;
  readonly changes: readonly string[];
}

export const RELEASE_NOTES: readonly ReleaseNotes[] = [
  {
    version: '1.0.0',
    changes: [
      'CapyGit 1.0: primeira versão também para a Microsoft Store, onde as atualizações chegam pela própria loja.',
    ],
  },
  {
    version: '0.20.0',
    changes: [
      'Jenkins e Grafana: a senha ou o token pode vir de um item do Bitwarden. Você escolhe o item em Configurar e o CapyGit guarda só qual item é, nunca a senha.',
      'Atualização: o CapyGit só avisa que tem versão nova. Ao clicar, mostra qual é a versão e o que tem nela, e baixa e instala só quando você mandar.',
      'Preparação da versão para a Microsoft Store, que se atualiza pela própria loja.',
    ],
  },
  {
    version: '0.19.1',
    changes: ['A página do projeto no GitHub ganhou prints das telas do CapyGit.'],
  },
  {
    version: '0.19.0',
    changes: [
      'O CapyGit agora tem uma versão só: a que era a "CapyGit Rust" passa a se chamar CapyGit, e a versão Electron deixa de existir. Quem usava a Electron recebe o CapyGit novo pela atualização automática, com os repositórios, as preferências e as senhas como estavam.',
      'No Linux, o CapyGit passa a se atualizar sozinho também (AppImage e .deb).',
      'Push de uma branch que voltou para um commit anterior: em vez de só dizer para fazer pull, o CapyGit oferece o pull ou o push forçado.',
    ],
  },
  {
    version: '0.18.1',
    changes: [
      'Versão Rust: corrigido arrastar uma branch para cima de outra, que não abria o menu de merge, rebase e reset.',
    ],
  },
  {
    version: '0.18.0',
    changes: [
      'Nova opção "Adicionar pasta": escolha uma pasta e todos os repositórios dela e das subpastas do primeiro nível entram de uma vez na lista.',
      'As versões Electron e Rust agora compartilham tudo: abas abertas, tema, painéis e as configurações do Jenkins e do Grafana. Trocar de versão não muda nada nem pede a senha de novo.',
      'Token do Jenkins e senha do Grafana agora ficam no cofre de senhas do sistema (no Windows, o Gerenciador de Credenciais). Quem já tinha salvo na versão Electron não precisa digitar de novo.',
      'No Windows há um instalador só, com as duas versões. A atualização automática usa ele e atualiza as versões que você tem instaladas, sem perguntar nada.',
      'A versão Rust passa a se atualizar sozinha no Windows.',
    ],
  },
  {
    version: '0.17.1',
    changes: [
      'Nova versão Rust do CapyGit: a mesma interface, bem mais leve (instalador de cerca de 6 MB e menos memória). No Windows, o instalador pergunta se você quer a versão Electron, a Rust ou as duas.',
      'Com as duas instaladas, o botão "Usar a versão Rust" (ou "Electron"), ao lado da versão na barra de status, troca de versão. A escolhida passa a ser a padrão: os atalhos abrem ela até você trocar de novo.',
      'As duas versões usam a mesma lista de repositórios.',
      'Grafana: os logs dos ambientes de teste (tst) são buscados no Loki de homologação.',
    ],
  },
  {
    version: '0.16.0',
    changes: [
      'Grafana: escolha um intervalo de datas ("de" e "até") além dos últimos minutos ou horas, e o tempo do Ao vivo (5, 10, 15 ou 30 s).',
      'Grafana com vários Loki: a busca automática usa o Loki do ambiente (o de homologação para hmg e tst, o de produção para prd).',
      'As abas do Grafana mostram a branch e o ambiente, como "Grafana · develop (hmg)".',
      'Serviços escolhidos por você nunca são trocados pela busca automática.',
      'Exportar e Importar levam a lista inteira de repositórios com tudo o que cada um tem salvo (Jenkins, Grafana, branches protegidas), sem senhas. A importação inclui na lista os repositórios que existem no computador e aceita os arquivos antigos.',
      'Corrigida a lista de serviços na escolha do Grafana, que ficava ilegível com muitos serviços.',
    ],
  },
  {
    version: '0.15.0',
    changes: [
      'Nova aba Grafana por branch (para as branches com Jenkins): os logs do Loki do serviço, com busca, filtro de erros e avisos, período, "Ao vivo" e "Abrir no Grafana". Conecte com o seu usuário e senha do Grafana.',
      'Ao abrir a aba, o CapyGit procura sozinho no Loki o serviço de cada job do Jenkins da branch. Quando não acha, você escolhe numa lista com os mais parecidos primeiro.',
      'Os serviços do Grafana ficam salvos no projeto e podem ser exportados e importados. O Jenkins também ganhou "Importar".',
      'Depois de um merge numa branch com Jenkins, a aba do Jenkins dela abre sozinha para acompanhar o build.',
    ],
  },
  {
    version: '0.14.0',
    changes: [
      'Os repositórios não somem mais: a lista de recentes não tem limite, e todas as abas abertas voltam ao reiniciar. Um repositório só sai da lista quando você remove.',
      'As abas dos repositórios podem ficar numa lista na lateral esquerda, com rolagem e largura ajustável. O botão ao lado do "+" alterna entre o topo e a lateral.',
    ],
  },
  {
    version: '0.13.0',
    changes: [
      'Nova aba Terminal: um terminal de verdade dentro do CapyGit, já na pasta do repositório. Escolha o shell (PowerShell, Prompt de Comando, Git Bash, WSL, bash…) e abra quantos quiser.',
      'A opção Claude abre o terminal já rodando o Claude Code; quando ele termina, o terminal continua aberto.',
      'O merge agora sempre cria o commit de merge: uma hotfix mesclada na develop aparece como merge na árvore, e não como um commit feito direto na develop.',
      'Dois cliques numa branch remota com a local diferente perguntam se você quer resetar a local para o estado da remota.',
    ],
  },
  {
    version: '0.12.0',
    changes: [
      'Abrir um repositório ficou mais leve: o Jenkins só é consultado enquanto uma aba do Jenkins está aberta. As abas por branch aparecem na hora, lidas do arquivo do projeto.',
      'Ao trocar de branch, a aba do Jenkins dela abre sozinha e pisca para chamar a atenção.',
      'Qualquer job do Jenkins pode ser excluído da lista, manual ou automático. O automático excluído não volta sozinho; para tê-lo de novo, adicione manualmente.',
      'Adicionar job aceita vários nomes de uma vez, separados por vírgula. Os recusados ficam no campo, com o motivo.',
    ],
  },
  {
    version: '0.11.0',
    changes: [
      'Jenkins: clique num job para ver todas as etapas do build, com o tempo de cada uma contando ao vivo. Etapas com falha têm "Ver log", que abre o console do Jenkins com os erros em destaque.',
      'Jenkins: Gerenciar jobs lista todos os jobs (automáticos e manuais) para escolher quais aparecem, com os últimos builds etapa por etapa e a linha do tempo, como no Jenkins.',
      'Jenkins: a coluna do nome do job se arrasta para mostrar nomes longos inteiros (duplo clique volta ao padrão), e mais jobs são achados automaticamente.',
      'Jenkins: o painel de baixo não pula mais para o Console enquanto os jobs atualizam.',
      'Stash: aplicar não apaga mais o stash. Clique nele para ver os arquivos no painel da direita; Renomear e Excluir ficam no clique direito.',
      'Os stashes não aparecem mais misturados na árvore de commits.',
    ],
  },
  {
    version: '0.10.0',
    changes: [
      'Integração com o Jenkins: uma aba por branch (Jenkins · master, Jenkins · develop…) ao lado do Console, com o último build de cada job, a etapa em andamento ou a que falhou, atualizada a cada 10 segundos.',
      'Os jobs do repositório são achados pela URL do Git; os que não usam essa URL podem ser adicionados à mão, escolhendo a branch remota com busca.',
      'Os jobs ficam no .git/capygit.json de cada repositório, e um botão exporta os de todos os repositórios num arquivo só.',
      'Endereço, usuário e API token do Jenkins em Configurar, com teste de conexão. O token fica cifrado no cofre de senhas do sistema.',
      'Sem VPN, a aba avisa que o Jenkins está inacessível e mantém o último resultado na tela.',
    ],
  },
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
