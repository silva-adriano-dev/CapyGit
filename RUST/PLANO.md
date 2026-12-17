# CapyGit Rust: plano da migração

Uma versão do CapyGit com o processo principal em **Rust (Tauri)**, em vez de Electron. A
interface continua sendo o **mesmo Angular** da raiz do projeto, com a aparência idêntica.

> Situação: **todas as funcionalidades portadas** (não commitado). Caminho escolhido: **A** (o
> mesmo Angular, sem mudar nenhuma linha dele). Os 88 canais da versão Electron existem em
> `src/ipc/`: Git completo (branches, fetch/pull/push com progresso, merge, rebase, stash, tags,
> conflitos), askpass, Jenkins, Grafana, exportar/importar e terminal. Binário release: 11,3 MB.
>
> Diferenças da versão Electron:
> - Token do Jenkins e senha do Grafana ficam no cofre do sistema (Secret Service, Gerenciador
>   de Credenciais, Keychain), não no `safeStorage`: é preciso configurar de novo na versão Rust.
> - O próprio executável faz o papel do askpass (socket local em 127.0.0.1 com token).
> - Sem atualização automática ainda: `update:state` responde "unsupported".
>
> Rodar: `npm run build` na raiz, depois `~/.cargo/bin/cargo run` em `RUST/`. Teste automático
> só no build de debug: `CAPYGIT_E2E_SCRIPT=<arquivo.js>` injeta um script na página, que pode
> chamar `e2e:log`, `e2e:forgetSecrets` e `e2e:quit`.

## Versão padrão e instalação

- `capygit-versao.json` na pasta de configuração do sistema (`~/.config`, `%APPDATA%`):
  `{ "padrao": "rust" | "electron", "caminhos": { "rust": …, "electron": … } }`. Cada versão
  grava o próprio caminho ao abrir; a que não é a padrão abre a outra e se fecha (o processo
  aberto pela troca recebe `CAPYGIT_TROCA=1` e nunca redireciona de novo).
- As duas instaladas e nenhuma escolhida: a primeira que abrir pergunta (janela nativa).
- Botão "Usar a versão …" na barra de status (só aparece com a outra instalada): canal
  `app:switchVersion`.
- Os repositórios recentes são o mesmo arquivo nas duas (`<config>/capygit/recent-repos.json`).
- Windows: instalador único (`build/instalador-unificado.nsi`) com os instaladores de cada versão
  dentro. O da Electron sozinho (`…-windows-electron.exe`) continua sendo o da atualização
  automática. Linux: dois pacotes (`CapyGit-…deb` e `CapyGit-Rust-…deb`, mais os AppImage).
- A versão da Rust é a do `package.json` da raiz; o mesmo tag `v*` gera as duas.

## Objetivo

- Instalador bem menor (cerca de 10 MB, contra cerca de 100 MB do Electron).
- Menos memória em uso e abertura mais rápida.
- A mesma interface, o mesmo comportamento e as mesmas funções da versão Electron.

## Decisões

- **Tudo fica em `RUST/`.** Esta pasta guarda só o lado Rust. A versão Electron continua como
  está e não muda.
- **O Angular atual é usado sem mudar nenhuma linha dele (caminho A, escolhido).** Ele não é
  copiado nem editado: o build do Tauri só compila o Angular da raiz (`ng build`) e serve o
  resultado.
- **Como o Angular fala com o Rust.** Hoje, toda a comunicação do Angular com o processo
  principal passa por um único objeto, o `window.api`, que o preload do Electron injeta
  (`electron/preload.ts`). Ele tem dois métodos:
  - `invoke(canal, dados)` devolve uma Promise com a resposta;
  - `on(evento, função)` escuta os eventos e devolve uma função para parar de escutar.

  Na versão Rust, um script de inicialização do Tauri (`initialization_script`) define esse
  mesmo `window.api` antes de o Angular carregar:
  - `invoke` vira um `invoke` do Tauri;
  - `on` vira um `listen` do Tauri.

  Os canais, os eventos e os formatos de dados continuam os de `shared/types/ipc.ts`. O
  Angular não percebe a troca.
- **Erros.** O lado Rust devolve o erro como texto. O script os transforma em `Error`, para o
  `errorMessage` do Angular mostrar a mensagem como hoje.
- **Versão separada.** O nome é **"CapyGit Rust"**, com tags próprias (`rust-v0.1.0`, …) e
  instaladores próprios. Ela não atualiza por cima do CapyGit atual, para os dois poderem ser
  usados lado a lado e comparados.

### Caminhos descartados

- **B, uma cópia do Angular em `RUST/`:** daria liberdade para mudar a interface, mas seriam
  duas interfaces para manter.
- **C, uma interface nova toda em Rust (Dioxus, Slint, egui, iced):** seria preciso
  reescrever cerca de 16 mil linhas de interface, a um custo várias vezes maior, e não ficaria
  idêntico.

## O que é reescrito em Rust

Hoje, a parte Electron tem cerca de 5 mil linhas, mais 3 mil de testes.

| Hoje (Electron / Node)                  | Na versão Rust                              |
| --------------------------------------- | ------------------------------------------- |
| Chamadas ao `git` (CLI)                 | As mesmas chamadas ao `git`, via `std::process` |
| Leitura de log, status, diff, refs      | Os mesmos parsers, reescritos em Rust       |
| `.git/capygit.json` e arquivos do app   | `serde_json`                                |
| Jenkins e Grafana (`net.fetch`)         | `reqwest`                                   |
| Cofre de senhas (`safeStorage`)         | `keyring`                                   |
| Terminal (`node-pty`)                   | `portable-pty`; o xterm.js continua na interface |
| Diálogos de arquivo                     | Plugin de diálogo do Tauri                  |
| Atualização automática (electron-updater) | Atualizador do Tauri                      |
| Askpass (credenciais do Git)            | Servidor local equivalente em Rust          |

## Etapas

O app deve abrir e funcionar no fim de cada etapa.

1. **Base:** projeto Tauri em `RUST/`, build do Angular da raiz (sem alterá-lo) e o
   `window.api` injetado. Abrir um repositório, árvore de commits, detalhes, diff, preparar e commitar.
2. **Operações Git:** branch, checkout, merge (sempre com commit de merge), rebase, reset,
   cherry-pick, revert, stash, tags, fetch, pull e push com credenciais, e o resolvedor de
   conflitos.
3. **Integrações:** Jenkins e Grafana, com as mesmas regras de segurança: as credenciais nunca
   voltam para a interface, nunca ficam em texto puro e nunca vão para outro servidor.
4. **Terminal e entrega:** aba Terminal (escolha do shell e opção Claude), atualização
   automática e workflow de release.

Os testes atuais da parte Electron (`*.spec.ts`) servem de referência: cada um ganha um
equivalente em Rust.

## Pré-requisitos

### Máquina de desenvolvimento (Linux)

- **Rust:** dá para instalar na pasta do usuário com `rustup`, sem sudo.
- **Bibliotecas do sistema do Tauri:** pedem sudo e se instalam uma vez:

  ```
  sudo apt install pkg-config libwebkit2gtk-4.1-dev libsoup-3.0-dev \
    libjavascriptcoregtk-4.1-dev librsvg2-dev build-essential
  ```

### Geração da versão

- O GitHub Actions gera os instaladores de Windows e Linux com um **workflow novo** em
  `.github/workflows/`.
- Publicar esse workflow exige um token do GitHub com o escopo **`workflow`**:
  `gh auth refresh -h github.com -s workflow`, concluindo a autorização no navegador.
- Sem esse escopo, só dá para gerar a versão **Linux** na máquina local. Compilar para Windows
  a partir do Linux não é viável com o Tauri.

## Riscos e diferenças esperadas

- **Navegador do sistema.** O Tauri usa o WebView2 no Windows e o WebKitGTK no Linux, em vez
  do Chromium embutido.
  - No Windows, a interface fica praticamente igual.
  - No Linux, podem aparecer pequenas diferenças visuais e de desempenho, que vão exigir
    ajustes no CSS.
- **Atualizador diferente.** Quem usa a versão Electron precisa instalar a versão Rust uma
  vez. Depois disso, ela se atualiza sozinha.
- **Tamanho do trabalho.** São várias sessões. A estimativa é de alguns milhões de tokens no
  total, contando ler, reescrever, testar e corrigir.
