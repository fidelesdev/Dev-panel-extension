# Cursor Dev Panel

Extensão para **Cursor** (e VS Code) que orquestra serviços Node locais: start/stop/restart em paralelo, logs, `.env`, debug com breakpoints nativos e o último GitHub Actions da branch.

Repositório: [fidelesdev/Dev-panel-extension](https://github.com/fidelesdev/Dev-panel-extension)

## O que faz

- Detecta serviços automaticamente (sem `services.json`)
- Painel em grid: vários serviços ao mesmo tempo
- Start / Stop / Restart / Debug
- Editor de env (Ctrl+S salva)
- Debug Nest e Next (server, client, full stack + Chrome/Edge)
- Esconder, restaurar e adicionar pastas manualmente
- Badge do último Actions da branch; clique abre modal com jobs e logs

## Requisitos

- Cursor ou VS Code
- Node.js 18+
- Para Actions: [GitHub CLI](https://cli.github.com/) autenticado (`gh auth login`)

## Install (desenvolvimento)

```bash
git clone git@github.com:fidelesdev/Dev-panel-extension.git
cd Dev-panel-extension
npm install
npm run build
mkdir -p ~/.cursor/extensions
ln -sfn "$(pwd)" ~/.cursor/extensions/fidelesdev.cursor-dev-panel-0.2.0
```

Reinicie o Cursor. Activity bar → **Dev Panel**, ou `Ctrl+Shift+P` → `Dev Panel: Open`.

VSIX:

```bash
npm run package
# Extensions → Install from VSIX
```

## Uso

1. Abra um `.code-workspace` ou a pasta do monorepo
2. Abra o Dev Panel
3. Rode e debugue os serviços; breakpoints usam a UI nativa do Cursor

**Editar serviços** no topo: esconder detectados, remover manuais, adicionar pasta com `package.json`.

Preferências ficam em `.cursor-dev-panel/config.json` na raiz do workspace.

### Discovery

| Como o editor abriu | Candidatos |
| --- | --- |
| `.code-workspace` (multi-root) | cada pasta do workspace |
| pasta simples | cada subpasta direta da raiz |

Só entram pastas com `package.json` **e** pelo menos um script.

Script inferido: `dev` → `start:dev` → `develop` → `start` → primeiro script.

Package manager: `pnpm` / `yarn` / `bun` / `npm` (lockfile).

Env: `.env.local` → `.env.development` → `.env`.

Debug: portas `9229`, `9230`, … por serviço.

### Debug Next

No card Next: **Server-side**, **Client-side** ou **Full stack**. Client/Full pedem browser (Chrome padrão).

URL: `PORT` / `APP_URL` / `NEXT_PUBLIC_APP_URL` no env, senão `http://localhost:3000`.

### GitHub Actions

O badge **GH** usa o git da pasta do serviço (`origin` GitHub + branch atual). Clique abre o modal (jobs à esquerda, logs à direita). Runs em andamento atualizam a cada ~20s.

## Desenvolvimento

```bash
npm run check   # tsc --noEmit
npm run watch   # rebuild contínuo
npm run build
```

## Limitações

- Só Node
- Pasta simples: um nível de subpastas (use `.code-workspace` ou abra `apps/`)
- Sem Docker
- Actions depende do `gh`

## Licença

MIT
