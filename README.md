# DevPanel

**Orquestre serviços Node locais no VS Code e no Cursor** — start, stop, restart, logs, terminal embutido, `.env` e debug com breakpoints nativos, tudo em um painel.

## O que é

O DevPanel detecta automaticamente projetos Node no workspace (monorepos, pastas simples ou `.code-workspace`) e mostra cada serviço em um card. Você controla processos, logs, shell no diretório do serviço e sessões de debug sem sair do editor.

## Início rápido

1. Abra uma pasta com um ou mais projetos Node (`package.json` com scripts)
2. Abra o DevPanel por um destes caminhos:
   - **Activity Bar** — ícone do DevPanel na barra lateral esquerda
   - **Status Bar** — item **DevPanel** na barra inferior
   - **Command Palette** — `Ctrl+Shift+P` → **DevPanel: Open**
3. Nos cards detectados, use **Start**, **Stop**, **Restart** ou **Debug**

## Recursos

- **Discovery automático** — sem `services.json`; detecta `package.json` com scripts
- **Painel em grid** — vários serviços lado a lado
- **Logs e terminal** — abas por serviço; terminal no `cwd` do projeto
- **Start / Stop / Restart / Debug** — debug Nest e Next (server, client, full stack)
- **Editor de env** — abre `.env` no editor nativo da IDE
- **GitHub Actions** — badge da branch atual; clique abre jobs e logs (requer `gh` autenticado)
- **Gerenciar serviços** — esconder detectados, adicionar pastas manualmente, restaurar ocultos

## Como usar

### Abrir o painel

- **Activity Bar:** clique no ícone do DevPanel — a sidebar **Services** abre e o painel em grid é exibido
- **Status Bar:** clique em **DevPanel** na barra inferior
- **Command Palette:** `Ctrl+Shift+P` → **DevPanel: Open**

A sidebar **Services** também permite start/stop rápido na lista de serviços.

### Controlar serviços

Cada card mostra nome, status, comando e ações. Para um serviço parado, clique **Start** ou **Debug**. Com o serviço rodando, use **Stop** ou **Restart**. O mesmo fluxo funciona pelos ícones inline na sidebar **Services**.

### Logs e terminal

- **Logs** — saída do processo em tempo real
- **Terminal** — shell interativo no diretório do serviço (migrations, testes pontuais, etc.)

As abas são independentes: você pode alternar entre Logs e Terminal sem perder o shell aberto.

### Debug com breakpoints

Clique **Debug** no card. Para **Next.js**, escolha *Server-side*, *Client-side* ou *Full stack*. Coloque breakpoints no código e dispare a rota — a execução pausa na UI nativa de debug do editor.

### Variáveis de ambiente

Clique **Editar env** no card. O arquivo `.env` (ou variante detectada: `.env.local`, `.env.development`) abre no editor nativo. Alterações valem no próximo start/restart.

### GitHub Actions

O badge **GH** no card mostra o status do último workflow da branch atual. Clique para abrir o modal com jobs (esquerda) e logs (direita). Runs em andamento atualizam automaticamente.

### Gerenciar quais serviços aparecem

No topo do painel, use **Editar serviços** para:

- **Esconder** serviços detectados que você não quer ver
- **Adicionar** manualmente uma pasta com `package.json`
- **Restaurar** serviços escondidos ou remover entradas manuais

Preferências ficam em `.devpanel/config.json` na raiz do workspace (compatível com `.cursor-dev-panel/` legado).

## Requisitos

| Item | Versão |
|------|--------|
| VS Code / Cursor | 1.85+ |
| Node.js | 18+ |
| GitHub Actions (opcional) | [GitHub CLI](https://cli.github.com/) autenticado (`gh auth login`) |

## Como os serviços são detectados

| Workspace aberto | O que entra |
|------------------|-------------|
| `.code-workspace` (multi-root) | cada pasta do workspace |
| pasta simples | a raiz (se for Node) **e** cada subpasta direta |

Entram apenas pastas com `package.json` e pelo menos um script npm. Pastas de build (`dist`, `build`, `.next`, etc.) são ignoradas.

**Script usado:** `dev` → `start:dev` → `develop` → `start` → primeiro script disponível.

**Package manager:** detectado pelo lockfile (`pnpm`, `yarn`, `bun` ou `npm`).

## Limitações

- Apenas projetos **Node**
- Em pasta simples: raiz + um nível de subpastas (use `.code-workspace` ou abra `apps/` para ir mais fundo)
- Sem integração Docker
- Badge de Actions depende do `gh` CLI e de repositório GitHub

## Problemas e sugestões

Abra uma issue em [github.com/fidelesdev/DevPanel-extension/issues](https://github.com/fidelesdev/DevPanel-extension/issues).

## Licença

MIT
