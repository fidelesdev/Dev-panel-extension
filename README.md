# DevPanel

Extensão para **VS Code** (e editores compatíveis) que orquestra serviços Node locais: start/stop/restart em paralelo, logs, `.env`, debug com breakpoints nativos e o último GitHub Actions da branch.

Repositório: [fidelesdev/DevPanel-extension](https://github.com/fidelesdev/DevPanel-extension)

## O que faz

- Detecta serviços automaticamente (sem `services.json`)
- Painel em grid: vários serviços ao mesmo tempo
- Abas **Logs** e **Terminal** por serviço (shell no cwd do projeto)
- Start / Stop / Restart / Debug
- Editor de env: abre o arquivo no editor nativo da IDE
- Debug Nest e Next (server, client, full stack + Chrome/Edge)
- Esconder, restaurar e adicionar pastas manualmente
- Badge do último Actions da branch; clique abre modal com jobs e logs

## Requisitos

- VS Code 1.85+ (ou editor compatível com a API de extensões)
- Node.js 18+
- Para Actions: [GitHub CLI](https://cli.github.com/) autenticado (`gh auth login`)

## Install (desenvolvimento)

```bash
git clone git@github.com:fidelesdev/DevPanel-extension.git
cd DevPanel-extension
npm install
npm run build
```

Symlink para a pasta de extensões do editor (ajuste o destino):

```bash
# VS Code
mkdir -p ~/.vscode/extensions
ln -sfn "$(pwd)" ~/.vscode/extensions/fidelesdev.devpanel-0.3.0

# Outros editores compatíveis (ex.: Cursor)
mkdir -p ~/.cursor/extensions
ln -sfn "$(pwd)" ~/.cursor/extensions/fidelesdev.devpanel-0.3.0
```

Reinicie o editor. Activity bar → **DevPanel**, ou `Ctrl+Shift+P` → `DevPanel: Open`.

VSIX:

```bash
npm run package
# Extensions → Install from VSIX
```

## Uso

1. Abra a pasta do serviço Node, um monorepo, ou um `.code-workspace`
2. Abra o DevPanel
3. Rode e debugue os serviços; breakpoints usam a UI nativa do editor

**Editar serviços** no topo: esconder detectados, remover manuais, adicionar pasta com `package.json`.

Preferências ficam em `.devpanel/config.json` na raiz do workspace.

### Discovery

| Como o editor abriu | Candidatos |
| --- | --- |
| `.code-workspace` (multi-root) | cada pasta do workspace |
| pasta simples | a própria raiz (se for um serviço Node) **e** cada subpasta direta |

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
- Pasta simples: raiz + um nível de subpastas (ignora `dist`/`build`/etc.; use `.code-workspace` ou abra `apps/` para ir mais fundo)
- Sem Docker
- Actions depende do `gh`

## Licença

MIT
