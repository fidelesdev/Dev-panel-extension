# DevPanel

**Orquestre serviços Node locais num só painel** — iniciar, parar, reiniciar, logs, terminal, `.env`, CPU/RAM e debug com breakpoints, no VS Code, no Cursor ou num app desktop próprio.

## O que é

O DevPanel detecta automaticamente os serviços Node de um projeto (monorepos, pastas simples ou `.code-workspace`) e mostra todos numa lista com o estado de cada um. Você vê o que está no ar, o que caiu e por quê, e age com um clique, sem malabarismo de terminais.

Existe em dois formatos, com a mesma interface:

- **Extensão para VS Code / Cursor** — o painel abre ao lado do editor e herda o tema dele.
- **App desktop (Linux)** — janela própria com vários projetos ao mesmo tempo, ícone na bandeja, tema claro/escuro e um servidor MCP para agentes de IA.

A interface fala **português e inglês**, conforme o idioma do editor ou do sistema.

## Início rápido (extensão)

1. Abra uma pasta com um ou mais projetos Node (`package.json` com scripts).
2. Abra o DevPanel por um destes caminhos:
   - **Activity Bar** — ícone do DevPanel na barra lateral
   - **Status Bar** — item **DevPanel** na barra inferior
   - **Command Palette** — `Ctrl+Shift+P` → **DevPanel: Open**
3. Na lista, clique **Iniciar** no serviço que quiser subir.

## O painel

- **Lista de serviços** — cada linha mostra o estado, a pasta, a porta, CPU e RAM, com **Iniciar/Parar** ao lado.
- **Mapa do projeto** — um quadrado por serviço, colorido pelo estado: quadrado cheio rodando, meio quadrado em debug, riscado quando caiu, vazado quando parado. Clique para selecionar.
- **Busca e filtros** — busque por nome, pasta ou comando (`/` foca a busca) e filtre por *Todos*, *Ativos*, *Com erro*, *Parados* ou *Ocultos*.
- **Serviço caiu?** — o painel mostra o código de saída e a hora, e destaca **Iniciar** para subir de novo.
- **Detalhe do serviço** — ação principal sempre em primeiro lugar, endereço clicável, porta do inspector, CPU/RAM e PID, e as abas:
  - **Logs** — horário em cada linha, linhas de erro destacadas, filtro, *Só erros*, *Copiar* e *Limpar*; a rolagem automática pausa enquanto você lê.
  - **Terminal** — shell interativo na pasta do serviço (migrations, testes pontuais etc.).
  - **GitHub Actions** — último workflow da branch atual, com jobs e logs (requer `gh` autenticado).
- **Menu ⋯ do serviço** — renomear, configurar ações, limpar logs, esconder da lista (com *Desfazer*) ou remover uma pasta adicionada manualmente.
- **Menu ⋯ do projeto** — adicionar pasta de serviço, parar todos os serviços, lista compacta e, no app desktop, tema e servidor MCP.
- **Atalhos** — `j`/`k` ou setas percorrem a lista, `F` liga o modo foco (o serviço ocupa a tela toda), `Esc` sai.

### Debug com breakpoints

Clique **Debug** no serviço parado. Nest e Next são reconhecidos automaticamente.

- **Extensão:** o debugger do editor se conecta sozinho. Para **Next.js**, escolha *Debug do servidor*, *Debug do navegador* ou *Debug completo*.
- **App desktop:** o serviço sobe com o inspector aberto e o botão **DevTools** abre o Chrome DevTools nele.

Para customizar, use **Configurar ações**: `${debugPort}` no comando de Debug recebe a porta escolhida; sem ele, a porta vai por `NODE_OPTIONS=--inspect`.

### Ações personalizadas

Em **Configurar ações** você pode trocar os comandos de Iniciar e Debug, escolher cores e criar ações próprias (por exemplo, `npx prisma migrate dev`). Ações personalizadas rodam no terminal do serviço.

### Variáveis de ambiente

**Editar .env** abre o arquivo do serviço (`.env`, `.env.local`, `.env.development`…). Na extensão ele abre no editor; no app desktop, num editor embutido com *Salvar e reiniciar*. As alterações valem no próximo início.

### Quais serviços aparecem

| Projeto aberto | O que entra |
|----------------|-------------|
| `.code-workspace` (multi-root) | cada pasta do workspace |
| pasta simples | a raiz (se for Node) **e** cada subpasta direta |

Entram apenas pastas com `package.json` e pelo menos um script npm. Pastas de build (`dist`, `build`, `.next` etc.) são ignoradas.

- **Script usado:** `dev` → `start:dev` → `develop` → `start` → primeiro script disponível.
- **Package manager:** detectado pelo lockfile (`pnpm`, `yarn`, `bun` ou `npm`).

Serviços escondidos, pastas manuais, nomes e ações ficam em `.devpanel/config.json` na raiz do projeto (compatível com o `.cursor-dev-panel/` legado).

## App desktop

O app desktop (Tauri) reúne vários projetos numa barra lateral, cada um com sua cor e a contagem de serviços ativos. Ele fica na bandeja quando a janela é fechada e oferece tema do sistema, claro ou escuro.

### Servidor MCP para agentes de IA

Pelo menu **⋯ → Servidor MCP…**, o app se registra como servidor MCP (`fdls-devpanel`) no Cursor, no Claude Code e no Claude Desktop. Com ele, um agente lista projetos e serviços, inicia, para, debuga, lê logs, usa o terminal e edita serviços e `.env` — e tudo o que ele faz aparece ao vivo no painel. Para outros agentes, o mesmo menu copia a configuração JSON.

### Gerar o app

Ainda não há binários publicados; gere a partir do código (requer Node 22+, Rust e as dependências do Tauri para Linux):

```bash
npm install
cd apps/desktop
npm install
npm run build
```

O AppImage e o `.deb` saem em `apps/desktop/src-tauri/target/release/bundle/`.

## Requisitos

| Item | Versão |
|------|--------|
| VS Code / Cursor (extensão) | 1.85+ |
| Node.js | 18+ |
| GitHub Actions (opcional) | [GitHub CLI](https://cli.github.com/) autenticado (`gh auth login`) |

## Limitações

- Apenas projetos **Node**.
- Em pasta simples: raiz + um nível de subpastas (use `.code-workspace` ou abra `apps/` para ir mais fundo).
- Sem integração com Docker.
- O app desktop é testado apenas no Linux.
- A aba GitHub Actions depende do `gh` CLI e de repositório no GitHub.

## Estrutura do repositório

| Pasta | Conteúdo |
|-------|----------|
| `src/` | extensão do VS Code / Cursor |
| `apps/desktop/` | app desktop (Tauri + sidecar Node + servidor MCP) |
| `packages/core/` | backend compartilhado: descoberta, processos, debug, protocolo |
| `packages/ui/` | interface do painel, compartilhada pelos dois |

O sistema visual está documentado em `DESIGN.md`.

## Problemas e sugestões

Abra uma issue em [github.com/fidelesdev/DevPanel/issues](https://github.com/fidelesdev/DevPanel/issues).

## Licença

MIT
