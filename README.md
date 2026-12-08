# CapyGit

Cliente Git desktop (Electron + Angular) com gráfico de commits e integração com GitHub e GitLab.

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

O CapyGit instalado (instalador do Windows, AppImage ou `.deb`) procura versões novas nos releases do GitHub ao abrir e a cada 6 horas. A versão nova é baixada em segundo plano; um botão na barra de status reinicia o app já atualizado (ou ela é instalada ao fechar). Clicar na versão, no canto da barra de status, procura atualizações na hora. A versão portátil do Windows não se atualiza sozinha.

Para isso o release precisa dos arquivos `latest.yml`, `latest-linux.yml` e `*.blockmap`, que o workflow já publica junto com os instaladores.

## Requisitos

- Node.js 24+ e npm 11+
- Git 2.30+ no PATH (o app detecta e avisa se faltar)

## Desenvolvimento

```bash
npm install
npm start          # ng serve + Electron apontando para http://localhost:4200
npm run web        # só a interface no navegador (sem Electron; window.api usa um substituto)
```

## Verificação

```bash
npm run lint       # ESLint (src, electron, shared)
npm test           # testes do Angular (Vitest) + testes do processo main
npm run build      # build do Angular e compilação do Electron
npm run electron:prod  # abre o app usando o build de produção
npm run dist       # gera instaladores em release/ (AppImage/deb, NSIS, dmg)
```

## Estrutura

```
electron/   processo main e preload (Node)
  ipc/        handlers por domínio, registrados via handle() tipado
  services/   Git, provedores, autenticação…
  utils/      protocolo app://, verificação de origem
shared/     tipos usados pelo main e pelo Angular (contrato IPC)
src/app/
  core/       acesso ao window.api, tema, informações do app
  layout/     toolbar, painéis redimensionáveis, barra de status
  features/   telas (boas-vindas; demais nas próximas fases)
```

## Segurança

- `contextIsolation`, `sandbox` e sem `nodeIntegration`; o preload expõe só `window.api`.
- O build é servido por `app://capygit/` com CSP restritiva, nunca por `file://`.
- Todo handler IPC recusa chamadas que não venham da origem do app.
- Comandos Git com argumentos em array, sem shell.

## Progresso

- [x] **Fase 0 — Fundação**: Angular + Electron, preload com `contextBridge`, tipos compartilhados,
      layout com painéis redimensionáveis, tema claro/escuro, detecção do Git, ESLint/Prettier e CI.
- [ ] Fase 1 — Leitura do repositório
- [ ] Fase 2 — Gráfico de commits
- [ ] Fase 3 — Escrita local
- [ ] Fase 4 — Remotos e autenticação
- [ ] Fase 5 — Merge, rebase e conflitos
- [ ] Fase 6 — Pull/Merge Requests
- [ ] Fase 7 — Produtividade e polimento
- [ ] Fase 8 — Release 1.0
