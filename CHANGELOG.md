# Changelog

## Unreleased

- Título dos serviços editável no modo de edição (vazio volta ao nome detectado)
- Botão **Configurar ações** no modo de edição:
  - comandos de Start e Debug editáveis (`${debugPort}` recebe a porta; sem ele, usa `NODE_OPTIONS=--inspect`)
  - cores de todas as ações a partir da paleta do tema
  - ações personalizadas que rodam no terminal do card
- Customizações salvas em `.devpanel/config.json` (`services`, por pasta). Versões anteriores descartam esse campo ao regravar o arquivo

## 0.3.4

- Item **DevPanel** na Status Bar (barra inferior) para abrir o painel com um clique

## 0.3.3

- Corrige Activity Bar: `viewsContainers.icon` deve ser `string`, não `{ light, dark }` (container nem era registrado)
- Ícone da Activity Bar: grid 2×2 em `media/activity-icon.svg`

## 0.3.2

- Ícone visível na Activity Bar (SVG com `fill`, não `stroke`)
- Ícone da extensão no catálogo (`media/icon.png`)
- Tree view registrada sempre na ativação (ícone aparece mesmo sem workspace)
- Clique na Activity Bar abre o painel em grid
- Corrige start/stop/debug na sidebar (argumentos do comando repassados)
- README reescrito para usuários finais, com placeholders para GIFs

## 0.3.1

- Corrige `devPanel.open not found` no catálogo: comandos registram sempre; `node-pty` entra no VSIX
- `node-pty` carrega só ao abrir a aba Terminal (extensão ativa mesmo se PTY falhar)

## 0.3.0

- Abas **Logs** / **Terminal** em cada card (xterm + PTY no cwd do serviço)
- Terminal usa tipografia do `terminal.integrated` (fonte, tamanho, peso, line height)
- Copiar/colar no terminal via clipboard do editor
- **Editar env** abre o arquivo no editor nativo da IDE (`vscode.open`, sem modal stale)
- Não recria cards a cada start/stop (preserva terminal aberto)

## 0.2.2

- Ignora pastas de build (`dist`, `build`, `out`, etc.) no discovery de subpastas

## 0.2.1

- Detecta serviço quando a pasta aberta é o próprio projeto Node (não só subpastas)
- Resolve `npm`/`pnpm`/`yarn`/`bun` no PATH do editor (corrige `spawn npm` em installs GUI)
- Branding e docs só como DevPanel

## 0.2.0

- Discovery automático de serviços Node (`package.json` + script)
- Start / stop / restart / debug em paralelo
- Editor de `.env` (Ctrl+S para salvar)
- Debug Nest (`--debug=PORT`) e Next (server / client / full stack)
- Modo de edição: esconder, mostrar e adicionar pastas manuais
- GitHub Actions: badge por serviço e modal com jobs/logs (`gh`)
