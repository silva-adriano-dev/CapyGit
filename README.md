# CapyGit

Cliente Git desktop (Tauri + Angular) com gráfico de commits e integração com GitHub e GitLab.

> **Projeto com fins de estudo.** O CapyGit é desenvolvido para aprender e praticar Rust, Angular e o funcionamento interno do Git. Ele é gratuito, de código aberto (MIT) e sem fins comerciais.

![Gráfico de commits com branches, tags e alterações não commitadas](docs/prints/grafico-escuro.png)

| Detalhes do commit                            | Diff de um arquivo                          |
| --------------------------------------------- | ------------------------------------------- |
| ![Detalhes do commit](docs/prints/commit.png) | ![Diff de um arquivo](docs/prints/diff.png) |

| Tema claro                                   | Tela inicial                            |
| -------------------------------------------- | --------------------------------------- |
| ![Tema claro](docs/prints/grafico-claro.png) | ![Tela inicial](docs/prints/inicio.png) |

_Prints feitos com um repositório de demonstração._

## Download

Baixe a versão mais recente na página de [Releases](https://github.com/silva-adriano-dev/CapyGit/releases/latest):

| Sistema                           | Arquivo                                   |
| --------------------------------- | ----------------------------------------- |
| Windows — instalador              | `CapyGit-<versão>-windows-instalador.exe` |
| Windows — portátil (sem instalar) | `CapyGit-<versão>-windows-portatil.exe`   |
| Linux — Debian/Ubuntu/Pop!_OS     | `CapyGit-<versão>-linux-amd64.deb`        |
| Linux — qualquer distribuição     | `CapyGit-<versão>-linux-x86_64.AppImage`  |

É preciso ter o Git 2.30+ instalado.

## Gerar uma nova versão

```bash
npm version minor -m "Versão %s"
git push --follow-tags
```

A tag `vX.Y.Z` dispara o workflow [Release](.github/workflows/release.yml), que testa, compila os instaladores de Linux e Windows e publica a release com os arquivos. Para gerar localmente: `npm run dist`.

## Atualização automática

O CapyGit instalado (instalador do Windows, AppImage ou `.deb`) procura versões novas nos releases do GitHub ao abrir e a cada 6 horas. Quando acha, só avisa na barra de status; ao clicar no aviso, mostra a versão e o que tem nela, e baixa e instala só se você mandar. O arquivo baixado é conferido pelo SHA-256 que o GitHub publica para ele. No `.deb`, o sistema pede a senha de administrador. Clicar na versão, no canto da barra de status, procura atualizações na hora. A versão portátil do Windows não se atualiza sozinha.

Até a 0.18 existia também uma versão Electron. Ela se atualiza pelos arquivos `latest.yml` e `latest-linux.yml` que o workflow publica: no Windows, o instalador tira a versão Electron (e a antiga "CapyGit Rust") e instala o CapyGit no lugar; no Linux, o AppImage é trocado pelo novo e o `.deb` novo substitui o pacote antigo. Repositórios, preferências e senhas continuam como estavam.

## Microsoft Store

A versão da loja é o mesmo app compilado com `--features loja`, que desliga a atualização pelo GitHub (a loja cuida disso), empacotada em MSIX a partir de [build/msix](build/msix). A loja assina o pacote, então não é preciso certificado. Para gerar:

1. No Partner Center, reserve o nome do app e copie os dados de "Identidade do produto".
2. No GitHub, em Settings → Secrets and variables → Actions, crie (como variable ou secret) `MSIX_IDENTITY_NAME` (Package/Identity/Name), `MSIX_PUBLISHER` (Package/Identity/Publisher, o `CN=...`) e `MSIX_PUBLISHER_NAME` (Package/Properties/PublisherDisplayName).
3. Na próxima tag, o workflow gera `CapyGit-X.Y.Z-microsoft-store.msix` no artefato `microsoft-store` da execução (fora da release pública). Envie esse arquivo no Partner Center. A versão do pacote é a do app com `.0` no fim (1.0.0 vira 1.0.0.0); a loja não aceita versão começando em 0.

## Requisitos

- Node.js 24+ e npm 11+
- Rust (stable) e as [dependências do Tauri](https://v2.tauri.app/start/prerequisites/) do seu sistema
- Git 2.30+ no PATH (o app detecta e avisa se faltar)

## Desenvolvimento

```bash
npm install
npm start          # compila a interface e abre o app (tauri dev)
npm run web        # só a interface no navegador (window.api usa um substituto)
```

## Verificação

```bash
npm run lint       # ESLint (src, shared)
npm test           # testes do Angular e de shared/ (Vitest)
cargo test --manifest-path src-tauri/Cargo.toml   # testes do Rust (depois de npm run build)
npm run build      # build da interface
npm run dist       # gera os instaladores (deb/AppImage no Linux, NSIS no Windows)
```

## Estrutura

```
src-tauri/  processo principal em Rust (Tauri)
  src/ipc/    canais chamados pela interface, por domínio (git, integrações, sistema)
  src/git/    chamadas ao git e leitura das saídas
  src/net/    Jenkins, Grafana e o cofre de senhas do sistema
  src/repo/   repositórios recentes, configurações por projeto, exportar/importar
  src/bridge.js  define o window.api que o Angular usa
shared/     tipos usados pelo Rust e pelo Angular (contrato IPC)
src/app/
  core/       acesso ao window.api, estado, tema, informações do app
  layout/     toolbar, painéis redimensionáveis, barra de status
  features/   telas
build/      instalador do Windows (NSIS)
```

## Segurança

- A interface só fala com o processo principal pelo `window.api`, com os canais de `shared/types/ipc.ts`.
- Tudo que chega da interface é validado no Rust antes de virar argumento do Git ou de uma requisição.
- Comandos Git com argumentos em lista, sem shell.
- Token do Jenkins e senha do Grafana ficam só no cofre de senhas do sistema e nunca voltam para a interface.

## Code signing policy

Política de assinatura de código dos instaladores do Windows.

_Pedido de certificado em análise: até a aprovação, os instaladores ainda saem sem assinatura._

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

- Os executáveis são compilados a partir deste repositório pelo [workflow de Release](.github/workflows/release.yml) do GitHub Actions, nunca na máquina de alguém.
- Só são assinados os executáveis do próprio CapyGit, gerados a partir do código deste repositório.
- Cada pedido de assinatura é aprovado manualmente antes de cada release.

**Papéis**

| Papel                                   | Membros                                                   |
| --------------------------------------- | --------------------------------------------------------- |
| Autores (committers)                    | [silva-adriano-dev](https://github.com/silva-adriano-dev) |
| Revisores (revisam contribuições e PRs) | [silva-adriano-dev](https://github.com/silva-adriano-dev) |
| Aprovadores (aprovam cada assinatura)   | [silva-adriano-dev](https://github.com/silva-adriano-dev) |

Todos os membros usam autenticação em dois fatores no GitHub e no SignPath.

### Privacidade

O CapyGit não coleta dados nem envia telemetria, e não tem servidor próprio. Ele só se conecta a outros sistemas nestes casos:

- **Comandos do Git pedidos por você** (clone, fetch, pull, push), para os remotos que você configurou, com as credenciais que você digitar.
- **Jenkins e Grafana**, só se você configurar: o app acessa apenas os endereços que você informou, com o usuário e o token ou senha que você deu, para listar jobs, builds, logs e painéis. Nada disso é repassado a outro servidor.
- **Bitwarden**, só se você escolher um item do cofre como origem da senha do Jenkins ou do Grafana: o CapyGit usa a CLI `bw` instalada no seu computador, que sincroniza com o servidor do Bitwarden da sua conta. A senha mestra é usada só para desbloquear o cofre e não é gravada.
- **Busca de atualizações**: a versão baixada do GitHub consulta os [releases deste repositório](https://github.com/silva-adriano-dev/CapyGit/releases) ao abrir e a cada 6 horas, e baixa a versão nova só quando você manda. Esse acesso segue a [política de privacidade do GitHub](https://docs.github.com/pt/site-policy/privacy-policies/github-general-privacy-statement). A versão da Microsoft Store não faz essa consulta; as atualizações chegam pela loja.

O que fica gravado no seu computador:

- **Configurações** (repositórios recentes, preferências e os endereços e usuários do Jenkins e do Grafana) em arquivos na pasta de configuração do sistema.
- **Token ou senha do Jenkins e do Grafana** no cofre de senhas do sistema operacional (Gerenciador de Credenciais do Windows ou o chaveiro do Linux), nunca em arquivo de texto. Quando a origem é o Bitwarden, o CapyGit guarda só qual item do cofre usar, e não a senha.
- Logins e senhas que o Git pede durante um comando são repassados só ao Git e não são gravados pelo CapyGit.

## Progresso

- [x] **Fase 0 — Fundação**: Angular + Tauri, `window.api` com tipos compartilhados,
      layout com painéis redimensionáveis, tema claro/escuro, detecção do Git, ESLint/Prettier e CI.
- [ ] Fase 1 — Leitura do repositório
- [ ] Fase 2 — Gráfico de commits
- [ ] Fase 3 — Escrita local
- [ ] Fase 4 — Remotos e autenticação
- [ ] Fase 5 — Merge, rebase e conflitos
- [ ] Fase 6 — Pull/Merge Requests
- [ ] Fase 7 — Produtividade e polimento
- [ ] Fase 8 — Release 1.0
